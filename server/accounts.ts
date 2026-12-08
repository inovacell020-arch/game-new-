// Contas e amigos no servidor do jogo (rotas /api/auth/* e /api/friends/*).
// Guardado no banco de dados SQLite server-data/contas.db (server/store.ts).
// Senha: PBKDF2-SHA256 com sal (mesmo src/account/password.ts do navegador), nunca em texto.
// Sessão: o navegador recebe um token aleatório; aqui só fica o SHA-256 dele, com validade.

import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  cleanEmail, cleanTag, newTag, passwordProblem, REMEMBER_MS, SHORT_MS,
  type Account, type KV, type RegisterInput, type Result,
} from '../src/account/accounts';
import { hashPassword, PBKDF2_ITERATIONS, sameHex } from '../src/account/password';
import { FRIENDS_KEY, LocalFriends, type PlayerCard } from '../src/account/friends';
import { cleanName, NAME_MAX, NAME_MIN } from '../src/lobby/profile';
import { memoryStore, validLinks, type AccountsStore, type Link, type Row } from './store';

type Presence = 'offline' | 'lobby' | 'room' | 'match';

const MAX_ACCOUNTS = 5000;
const MAX_SESSIONS = 10;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const same = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');
const pub = (r: Row): Account => ({ id: r.id, tag: r.tag, email: r.email, nick: r.nick });
const fail = (field: Extract<Result, { ok: false }>['field'], message: string): Result => ({ ok: false, field, message });

export class AccountsDb {
  private accounts: Row[];
  private links: Link[];

  /** store: banco (openStore), arquivo ou memória (testes) */
  constructor(
    private readonly store: AccountsStore = memoryStore(),
    private readonly now: () => number = Date.now,
    private readonly iterations = PBKDF2_ITERATIONS,
  ) {
    const d = store.load();
    // ID repetido (dado mexido à mão): fica a primeira conta
    const seen = new Set<string>();
    this.accounts = d.accounts.filter((r) => !seen.has(r.tag) && seen.add(r.tag));
    this.links = d.links;
  }

  get storage() { return this.store.kind; }
  close() { this.store.close(); }

  private saveAccount(r: Row): void { this.store.saveAccount(r); }

  get count() { return this.accounts.length; }

  private session(r: Row, remember: boolean): string {
    const token = randomBytes(32).toString('hex');
    const now = this.now();
    r.sessions = [...r.sessions.filter((s) => s.exp > now), { h: sha(token), exp: now + (remember ? REMEMBER_MS : SHORT_MS) }].slice(-MAX_SESSIONS);
    this.saveAccount(r);
    return token;
  }

  async register(i: Partial<RegisterInput>): Promise<Result & { token?: string }> {
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const email = cleanEmail(str(i.email));
    if (!email) return fail('email', 'Digite um e-mail válido (ex.: nome@gmail.com).');
    const nick = cleanName(str(i.nick));
    if (!nick) return fail('nick', `O apelido precisa ter de ${NAME_MIN} a ${NAME_MAX} letras, números, espaço, ponto, _ ou -.`);
    const pw = str(i.password);
    const problem = passwordProblem(pw);
    if (problem) return fail('password', problem);
    if (pw.normalize('NFKC') !== str(i.confirm).normalize('NFKC')) return fail('confirm', 'As duas senhas não são iguais.');
    const taken = () => this.accounts.some((a) => a.email === email) ? fail('email', 'Este e-mail já tem conta. Use a aba Entrar.')
      : this.accounts.some((a) => same(a.nick, nick)) ? fail('nick', 'Este apelido já está em uso. Escolha outro.') : null;
    const first = taken();
    if (first) return first;
    if (this.count >= MAX_ACCOUNTS) return fail('email', 'O servidor chegou ao limite de contas.');
    const salt = randomBytes(16).toString('hex');
    const hash = await hashPassword(pw, salt, this.iterations);
    const again = taken(); // outro cadastro igual terminou enquanto o hash era calculado
    if (again) return again;
    if (this.count >= MAX_ACCOUNTS) return fail('email', 'O servidor chegou ao limite de contas.');
    const r: Row = {
      id: randomBytes(16).toString('hex'), tag: newTag(new Set(this.accounts.map((a) => a.tag))), email, nick,
      salt, hash, iter: this.iterations, created: this.now(), level: 1, sessions: [],
    };
    this.accounts.push(r);
    try { this.saveAccount(r); } catch (e) {
      // banco recusou (ex.: e-mail repetido por outro caminho): não fica conta só na memória
      this.accounts.pop();
      throw e;
    }
    return { ok: true, account: pub(r), token: this.session(r, i.remember === true) };
  }

  async login(identifier: unknown, password: unknown, remember: unknown): Promise<Result & { token?: string }> {
    const id = typeof identifier === 'string' ? identifier.trim() : '';
    const pw = typeof password === 'string' ? password : '';
    if (!id) return fail('login', 'Digite seu e-mail ou apelido.');
    if (!pw) return fail('password', 'Digite sua senha.');
    const email = id.includes('@') ? cleanEmail(id) : null;
    const r = this.accounts.find((a) => (email ? a.email === email : same(a.nick, id.replace(/\s+/g, ' '))));
    const hash = await hashPassword(pw.slice(0, 256), r?.salt ?? '00'.repeat(16), r?.iter ?? this.iterations);
    if (!r || !sameHex(hash, r.hash)) return fail('login', 'E-mail/apelido ou senha incorretos.');
    return { ok: true, account: pub(r), token: this.session(r, remember === true) };
  }

  /** Conta dona do token (válido e não vencido), ou null. Usado também pelo WebSocket. */
  verify(token: string | null | undefined): Row | null {
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
    const h = sha(token), now = this.now();
    return this.accounts.find((a) => a.sessions.some((s) => s.exp > now && sameHex(s.h, h))) ?? null;
  }

  logout(token: string): void {
    const r = this.verify(token);
    if (!r) return;
    const h = sha(token);
    r.sessions = r.sessions.filter((s) => !sameHex(s.h, h));
    this.saveAccount(r);
  }

  rename(r: Row, raw: unknown): Result {
    const nick = cleanName(typeof raw === 'string' ? raw : '');
    if (!nick) return fail('nick', `O apelido precisa ter de ${NAME_MIN} a ${NAME_MAX} letras, números, espaço, ponto, _ ou -.`);
    if (this.accounts.some((a) => a.id !== r.id && same(a.nick, nick))) return fail('nick', 'Este apelido já está em uso. Escolha outro.');
    r.nick = nick;
    this.saveAccount(r);
    return { ok: true, account: pub(r) };
  }

  setLevel(r: Row, level: unknown): void {
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 90 || level === r.level) return;
    r.level = level;
    this.saveAccount(r);
  }

  /** Conta pelo ID público (8 dígitos). */
  byTag(tag: string): Row | undefined { return this.accounts.find((a) => a.tag === tag); }

  /**
   * Amigos de quem fez a requisição: as mesmas regras da versão do navegador.
   * Online/onde só aparece para amigos, e para quem buscou pelo ID exato (o ID é passado de propósito).
   */
  friendsOf(r: Row, presence: (accountId: string) => Presence, revealTag?: string): LocalFriends {
    const kv: KV = {
      getItem: (k) => (k === FRIENDS_KEY ? JSON.stringify({ v: 1, links: this.links }) : null),
      setItem: (k, v) => {
        if (k !== FRIENDS_KEY) return;
        let next: Link[];
        try { next = validLinks((JSON.parse(v) as { links?: unknown }).links); } catch { return; }
        this.store.saveLinks(next); // grava primeiro: se o banco recusar, a memória não muda
        this.links = next;
      },
      removeItem: () => {},
    };
    const byId = new Map(this.accounts.map((a) => [a.id, a]));
    const show = new Set<string>();
    for (const l of this.links) if (l.s === 'friends' && (l.a === r.id || l.b === r.id)) show.add(l.a === r.id ? l.b : l.a);
    if (revealTag) { const t = this.byTag(revealTag); if (t) show.add(t.id); }
    return new LocalFriends({ directory: () => this.accounts.map(pub) }, kv, async () => pub(r), (acc) => {
      const where = show.has(acc.id) ? presence(acc.id) : 'offline';
      return { level: byId.get(acc.id)?.level ?? 1, online: where !== 'offline', ...(where !== 'offline' ? { where } : {}) };
    });
  }
}

// ------------------------------------------------------------------ rotas HTTP

const BODY_MAX = 8 * 1024;

function send(res: ServerResponse, status: number, data: unknown): true {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
  return true;
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok, bad) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > BODY_MAX) { bad(new Error('grande demais')); req.removeAllListeners('data'); req.pause(); return; }
      parts.push(c);
    });
    req.on('end', () => {
      if (!parts.length) { ok({}); return; }
      try {
        const d = JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
        ok(d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {});
      } catch { bad(new Error('JSON inválido')); }
    });
    req.on('error', bad);
  });
}

/** Limite de tentativas de entrar/cadastrar por IP (contra adivinhar senha). */
class RateLimit {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {}
  take(key: string): boolean {
    const t = this.now(), list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.max) { this.hits.set(key, list); return false; }
    list.push(t);
    this.hits.set(key, list);
    // muitos IPs: tira só os que já passaram da janela (nunca zera um IP bloqueado)
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);
    return true;
  }
}

/** Rota para o apiRoutes do server/main.ts. Devolve true quando a requisição era dela. */
export function accountRoutes(db: AccountsDb, presence: (accountId: string) => Presence, now: () => number = Date.now) {
  const limit = new RateLimit(20, 5 * 60_000, now);
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    if (!path.startsWith('/api/auth/') && path !== '/api/friends' && !path.startsWith('/api/friends/')) return false;
    const method = req.method ?? 'GET';
    const bearer = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
    let body: Record<string, unknown> = {};
    if (method === 'POST') {
      try { body = await readBody(req); } catch (e) {
        // responde e fecha a conexão (o resto do pedido grande nem é lido)
        res.setHeader('connection', 'close');
        res.on('finish', () => req.destroy());
        return send(res, 400, { erro: `Pedido inválido (${(e as Error).message}).` });
      }
    }
    const ip = req.socket.remoteAddress ?? '?';

    if (method === 'GET' && path === '/api/auth/info') return send(res, 200, { contas: db.count });
    if (method === 'POST' && (path === '/api/auth/register' || path === '/api/auth/login')) {
      if (!limit.take(ip)) return send(res, 429, { erro: 'Muitas tentativas. Espere alguns minutos e tente de novo.' });
      const r = path === '/api/auth/register'
        ? await db.register(body as Partial<RegisterInput>)
        : await db.login(body.login, body.password, body.remember);
      return send(res, 200, r);
    }

    const me = db.verify(bearer);
    if (!me) return send(res, 401, { erro: 'Sessão vencida. Entre de novo.' });
    if (method === 'GET' && path === '/api/auth/me') return send(res, 200, { account: pub(me) });
    if (method === 'POST' && path === '/api/auth/logout') { db.logout(bearer!); return send(res, 200, { ok: true }); }
    if (method === 'POST' && path === '/api/auth/rename') return send(res, 200, db.rename(me, body.nick));
    if (method === 'POST' && path === '/api/auth/level') { db.setLevel(me, body.level); return send(res, 200, { ok: true }); }

    const q = (url.searchParams.get('q') ?? '').slice(0, 40);
    const fr = db.friendsOf(me, presence, path === '/api/friends/search' ? cleanTag(q) ?? undefined : undefined);
    const target = typeof body.id === 'string' ? body.id : '';
    try {
      if (method === 'GET' && path === '/api/friends/me') return send(res, 200, await fr.me());
      if (method === 'GET' && path === '/api/friends') return send(res, 200, { friends: await fr.friends() });
      if (method === 'GET' && path === '/api/friends/pending') return send(res, 200, await fr.pending());
      if (method === 'GET' && path === '/api/friends/search') return send(res, 200, { results: await fr.search(q) });
      if (method === 'POST' && path === '/api/friends/request') return send(res, 200, cleanTag(target) ? await fr.sendRequest(target) : { ok: false, reason: 'ID inválido.' });
      if (method === 'POST' && path === '/api/friends/accept') { await fr.accept(target); return send(res, 200, { ok: true }); }
      if (method === 'POST' && path === '/api/friends/decline') { await fr.decline(target); return send(res, 200, { ok: true }); }
      if (method === 'POST' && path === '/api/friends/remove') { await fr.remove(target); return send(res, 200, { ok: true }); }
    } catch (e) {
      return send(res, 409, { erro: (e as Error).message });
    }
    return send(res, 404, { erro: 'não encontrado' });
  };
}

export type { PlayerCard };
