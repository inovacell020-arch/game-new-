// Onde as contas ficam guardadas no PC que roda o servidor.
//
// Padrão: banco de dados SQLite (server-data/contas.db), que já vem dentro do Node.js
// (node:sqlite, Node 22.13 ou mais novo). Cada cadastro, login e amizade é gravado na hora,
// numa transação: se o PC desligar no meio, nada fica pela metade.
// Node antigo sem SQLite: usa um arquivo JSON (contas.json) e avisa no console.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export interface Session { h: string; exp: number }
export interface Row {
  id: string; tag: string; email: string; nick: string;
  salt: string; hash: string; iter: number; created: number;
  level: number; sessions: Session[];
}
export interface Link { a: string; b: string; s: 'pending' | 'friends' }

export interface AccountsStore {
  readonly kind: 'sqlite' | 'json' | 'memória';
  load(): { accounts: Row[]; links: Link[] };
  /** grava a conta e as sessões dela */
  saveAccount(r: Row): void;
  /** grava a lista inteira de amizades/pedidos */
  saveLinks(links: Link[]): void;
  close(): void;
}

/** Linha vinda do disco: só entra se estiver completa (arquivo antigo ou mexido à mão não derruba o servidor). */
export function validRow(r: Partial<Row> | null | undefined): Row | null {
  if (!r || typeof r.id !== 'string' || typeof r.tag !== 'string' || !/^[1-9]\d{7}$/.test(r.tag) || typeof r.email !== 'string'
    || typeof r.nick !== 'string' || typeof r.salt !== 'string' || typeof r.hash !== 'string' || typeof r.iter !== 'number') return null;
  const sessions = Array.isArray(r.sessions) ? r.sessions.filter((s) => s && typeof s.h === 'string' && typeof s.exp === 'number') : [];
  return {
    id: r.id, tag: r.tag, email: r.email, nick: r.nick, salt: r.salt, hash: r.hash, iter: r.iter,
    created: typeof r.created === 'number' ? r.created : 0, level: typeof r.level === 'number' ? r.level : 1, sessions,
  };
}

export function validLinks(v: unknown): Link[] {
  if (!Array.isArray(v)) return [];
  return v.filter((l): l is Link => !!l && typeof l.a === 'string' && typeof l.b === 'string' && l.a !== l.b && (l.s === 'pending' || l.s === 'friends'));
}

export function memoryStore(): AccountsStore {
  return { kind: 'memória', load: () => ({ accounts: [], links: [] }), saveAccount() {}, saveLinks() {}, close() {} };
}

/** Arquivo JSON gravado de forma atômica (troca de arquivo, nunca meio arquivo). */
export function jsonStore(file: string): AccountsStore {
  let accounts: Row[] = [], links: Link[] = [];
  const write = () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ v: 2, accounts, links }));
    renameSync(`${file}.tmp`, file);
  };
  return {
    kind: 'json',
    load() {
      const d = readJson(file);
      accounts = d.accounts; links = d.links;
      return { accounts: [...accounts], links: [...links] };
    },
    saveAccount(r) { const i = accounts.findIndex((a) => a.id === r.id); if (i >= 0) accounts[i] = r; else accounts.push(r); write(); },
    saveLinks(l) { links = l; write(); },
    close() {},
  };
}

/** Lê o contas.json (formato novo ou o da primeira versão, com os amigos como texto). */
function readJson(file: string): { accounts: Row[]; links: Link[] } {
  if (!existsSync(file)) return { accounts: [], links: [] };
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')) as { accounts?: unknown[]; links?: unknown; friends?: unknown };
    let links = validLinks(d.links);
    if (!links.length && typeof d.friends === 'string') { try { links = validLinks((JSON.parse(d.friends) as { links?: unknown }).links); } catch { /* sem amigos */ } }
    return { accounts: (d.accounts ?? []).map((r) => validRow(r as Partial<Row>)).filter((r): r is Row => !!r), links };
  } catch (e) {
    // estragado: guarda uma cópia e começa vazio (não apaga as contas de ninguém)
    const bad = `${file}.estragado-${Date.now()}`;
    try { renameSync(file, bad); } catch { /* segue */ }
    console.error(`Contas: ${file} não pôde ser lido (${(e as Error).message}). Cópia em ${bad}.`);
    return { accounts: [], links: [] };
  }
}

type Db = {
  exec(sql: string): void;
  prepare(sql: string): { run(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] };
  close(): void;
};

/** node:sqlite existe? (Node 22.13+; em versões antigas o require falha) */
export function sqliteAvailable(): boolean {
  try { createRequire(import.meta.url)('node:sqlite'); return true; } catch { return false; }
}

/** Esconde só o aviso "SQLite is an experimental feature" (o resto dos avisos do Node continua). */
let quiet = false;
function quietSqliteWarning(): void {
  if (quiet) return;
  quiet = true;
  const emit = process.emitWarning.bind(process) as (...a: unknown[]) => void;
  process.emitWarning = ((w: unknown, ...rest: unknown[]) => {
    if (String(w instanceof Error ? w.message : w).includes('SQLite is an experimental feature')) return;
    emit(w, ...rest);
  }) as typeof process.emitWarning;
}

export function sqliteStore(file: string): AccountsStore {
  mkdirSync(dirname(file), { recursive: true });
  quietSqliteWarning();
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (f: string) => Db };
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS contas (
      id TEXT PRIMARY KEY, tag TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, nick TEXT NOT NULL,
      nick_min TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, iter INTEGER NOT NULL,
      criada INTEGER NOT NULL, nivel INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessoes (
      h TEXT PRIMARY KEY, conta TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE, vence INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessoes_conta ON sessoes(conta);
    CREATE TABLE IF NOT EXISTS amizades (
      a TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      estado TEXT NOT NULL CHECK (estado IN ('pending', 'friends')), PRIMARY KEY (a, b)
    );
  `);
  const tx = (fn: () => void) => {
    db.exec('BEGIN IMMEDIATE');
    try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const upsert = db.prepare(`INSERT INTO contas (id, tag, email, nick, nick_min, salt, hash, iter, criada, nivel)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET nick = excluded.nick, nick_min = excluded.nick_min, salt = excluded.salt,
      hash = excluded.hash, iter = excluded.iter, nivel = excluded.nivel`);
  const delSessions = db.prepare('DELETE FROM sessoes WHERE conta = ?');
  const addSession = db.prepare('INSERT OR REPLACE INTO sessoes (h, conta, vence) VALUES (?, ?, ?)');
  const delLinks = db.prepare('DELETE FROM amizades');
  const addLink = db.prepare('INSERT OR REPLACE INTO amizades (a, b, estado) VALUES (?, ?, ?)');
  const putAccount = (r: Row) => {
    upsert.run(r.id, r.tag, r.email, r.nick, r.nick.toLocaleLowerCase('pt-BR'), r.salt, r.hash, r.iter, r.created, r.level);
    delSessions.run(r.id);
    for (const s of r.sessions) addSession.run(s.h, r.id, s.exp);
  };
  const putLinks = (links: Link[]) => { delLinks.run(); for (const l of links) addLink.run(l.a, l.b, l.s); };

  // primeira vez com banco: traz as contas do contas.json da versão anterior, se houver
  const legacy = join(dirname(file), 'contas.json');
  const empty = (db.prepare('SELECT COUNT(*) AS n FROM contas').all()[0] as { n: number }).n === 0;
  if (empty && existsSync(legacy)) {
    const old = readJson(legacy);
    // dado repetido (mexido à mão) não pode travar a migração: fica a primeira conta
    const seen = new Set<string>(), keep: Row[] = [];
    for (const r of old.accounts) {
      const keys = [`id:${r.id}`, `tag:${r.tag}`, `email:${r.email}`, `nick:${r.nick.toLocaleLowerCase('pt-BR')}`];
      if (keys.some((k) => seen.has(k))) { console.warn(`Contas: conta repetida ignorada na migração (${r.nick}).`); continue; }
      keys.forEach((k) => seen.add(k));
      keep.push(r);
    }
    const ids = new Set(keep.map((r) => r.id));
    tx(() => { for (const r of keep) putAccount(r); putLinks(old.links.filter((l) => ids.has(l.a) && ids.has(l.b))); });
    try { renameSync(legacy, `${legacy}.migrado-para-banco`); } catch (e) { console.warn(`Contas: não deu para renomear ${legacy} (${(e as Error).message}); as contas já estão no banco.`); }
    console.log(`Contas: ${keep.length} conta(s) do contas.json passaram para o banco de dados.`);
  } else if (!empty && existsSync(legacy)) {
    console.warn(`Contas: existe ${legacy}, mas o banco já tem contas; esse arquivo foi ignorado.`);
  }

  return {
    kind: 'sqlite',
    load() {
      const sess = new Map<string, Session[]>();
      for (const s of db.prepare('SELECT h, conta, vence FROM sessoes WHERE vence > ?').all(Date.now()) as { h: string; conta: string; vence: number }[]) {
        (sess.get(s.conta) ?? sess.set(s.conta, []).get(s.conta)!).push({ h: s.h, exp: s.vence });
      }
      const accounts = (db.prepare('SELECT * FROM contas ORDER BY criada').all() as Record<string, unknown>[]).map((c) => validRow({
        id: c.id as string, tag: c.tag as string, email: c.email as string, nick: c.nick as string, salt: c.salt as string,
        hash: c.hash as string, iter: Number(c.iter), created: Number(c.criada), level: Number(c.nivel), sessions: sess.get(c.id as string) ?? [],
      })).filter((r): r is Row => !!r);
      const links = validLinks((db.prepare('SELECT a, b, estado AS s FROM amizades').all() as Link[]).map((l) => ({ ...l })));
      return { accounts, links };
    },
    saveAccount(r) { tx(() => putAccount(r)); },
    saveLinks(l) { tx(() => putLinks(l)); },
    close() { db.close(); },
  };
}

/** SQLite quando der; senão o arquivo JSON (com aviso). */
export function openStore(dir: string): AccountsStore {
  if (sqliteAvailable()) return sqliteStore(join(dir, 'contas.db'));
  console.warn(`Contas: este Node.js (${process.version}) não tem banco SQLite. Usando o arquivo contas.json. Instale o Node.js LTS mais novo para usar o banco.`);
  return jsonStore(join(dir, 'contas.json'));
}
