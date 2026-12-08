// Contas do jogo: cadastro (e-mail, apelido, senha), entrar e "lembrar login".
//
// AINDA SEM SERVIDOR: as contas ficam só NESTE navegador (localStorage). Outro PC ou
// outro navegador não vê a conta. Quando o servidor do jogo existir, esta mesma interface
// (register/login/current/logout/rename) passa a falar com ele e o resto do jogo não muda.
//
// Segurança mesmo sendo local:
// - a senha nunca é guardada, só o hash PBKDF2 com sal (password.ts);
// - "lembrar login" guarda um token de sessão aleatório (nunca a senha), e a conta guarda
//   só o SHA-256 desse token, com validade;
// - sem "lembrar", o token fica no sessionStorage e some quando o navegador fecha.

import { cleanName, NAME_MAX, NAME_MIN } from '../lobby/profile';
import { hashPassword, PBKDF2_ITERATIONS, randomHex, sameHex, sha256Hex } from './password';

export const ACCOUNTS_KEY = 'sfbr-contas-v1';
export const SESSION_KEY = 'sfbr-sessao-v1';
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 64;
export const EMAIL_MAX = 254;
/** "lembrar login": vale 30 dias */
export const REMEMBER_MS = 30 * 24 * 3600_000;
/** sem lembrar: até fechar o navegador, no máximo 12 h */
export const SHORT_MS = 12 * 3600_000;
const MAX_SESSIONS = 10;

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface StoredSession { h: string; exp: number }
interface StoredAccount {
  /** id interno (nunca aparece na tela) */
  id: string;
  /** ID público de 8 dígitos: o jogador mostra para os amigos, busca por ele */
  tag: string;
  email: string; nick: string;
  salt: string; hash: string; iter: number;
  created: number; sessions: StoredSession[];
}

/** O que o resto do jogo vê de uma conta (nunca hash nem sessões). */
export interface Account { id: string; tag: string; email: string; nick: string }

export type Field = 'email' | 'nick' | 'password' | 'confirm' | 'login';
export type Result = { ok: true; account: Account } | { ok: false; field: Field; message: string };

/**
 * O que a tela de conta e o lobby usam. Duas versões: AccountStore (só neste navegador)
 * e RemoteAccounts (remote.ts, no servidor do jogo, vale entre PCs). Escolha: accountsApi().
 */
export interface AccountsApi {
  /** true = contas no servidor do jogo */
  readonly remote: boolean;
  count(): Promise<number>;
  register(i: RegisterInput): Promise<Result>;
  login(identifier: string, password: string, remember: boolean): Promise<Result>;
  current(): Promise<Account | null>;
  logout(): Promise<void>;
  rename(accountId: string, nick: string): Promise<Result>;
}

export interface RegisterInput { email: string; nick: string; password: string; confirm: string; remember: boolean }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;
const fail = (field: Field, message: string): Result => ({ ok: false, field, message });
const pub = (a: StoredAccount): Account => ({ id: a.id, tag: a.tag, email: a.email, nick: a.nick });
export const TAG_RE = /^[1-9]\d{7}$/;

/** ID público novo, diferente dos que já existem. */
export function newTag(taken: ReadonlySet<string>): string {
  for (;;) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 90_000_000;
    const tag = String(10_000_000 + n);
    if (!taken.has(tag)) return tag;
  }
}

/** Aceita "48213907", "#48213907" ou com espaços. Devolve null se não parecer um ID. */
export function cleanTag(raw: string): string | null {
  const t = raw.replace(/[\s#]/g, '');
  return TAG_RE.test(t) ? t : null;
}
const same = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');

export function cleanEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return e.length <= EMAIL_MAX && EMAIL_RE.test(e) ? e : null;
}

/** Mensagem de erro da senha, ou null se estiver boa. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`;
  if (pw.length > PASSWORD_MAX) return `A senha pode ter no máximo ${PASSWORD_MAX} caracteres.`;
  if (pw.trim() === '') return 'A senha não pode ser só espaços.';
  return null;
}

function parseAccounts(raw: string | null): { list: StoredAccount[]; fixed: boolean } {
  if (!raw) return { list: [], fixed: false };
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return { list: [], fixed: false }; }
  const list = (d && typeof d === 'object' ? (d as { accounts?: unknown }).accounts : null);
  if (!Array.isArray(list)) return { list: [], fixed: false };
  const out: StoredAccount[] = [];
  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
    const email = cleanEmail(str('email')), nick = cleanName(str('nick'));
    const iter = typeof o.iter === 'number' && Number.isInteger(o.iter) && o.iter > 0 ? o.iter : 0;
    if (!str('id') || !email || !nick || !/^[0-9a-f]{32}$/.test(str('salt')) || !/^[0-9a-f]{64}$/.test(str('hash')) || !iter) continue;
    const sessions = Array.isArray(o.sessions)
      ? o.sessions.filter((s): s is StoredSession => !!s && typeof s === 'object' && typeof (s as StoredSession).h === 'string' && typeof (s as StoredSession).exp === 'number')
      : [];
    out.push({ id: str('id'), tag: TAG_RE.test(str('tag')) ? str('tag') : '', email, nick, salt: str('salt'), hash: str('hash'), iter, created: typeof o.created === 'number' ? o.created : 0, sessions });
  }
  // conta sem ID público (ou repetido): ganha um novo
  const seen = new Set<string>();
  let fixed = false;
  for (const a of out) {
    if (!a.tag || seen.has(a.tag)) { a.tag = newTag(new Set([...seen, ...out.map((x) => x.tag)])); fixed = true; }
    seen.add(a.tag);
  }
  return { list: out, fixed };
}

export interface AccountStoreOptions {
  /** onde ficam as contas e o token "lembrado" */
  local: KV;
  /** onde fica o token sem "lembrar" (some ao fechar o navegador) */
  session: KV;
  now?: () => number;
  /** só para testes: PBKDF2 mais rápido */
  iterations?: number;
}

export class AccountStore implements AccountsApi {
  readonly remote = false;
  private readonly local: KV;
  private readonly session: KV;
  private readonly now: () => number;
  private readonly iterations: number;

  constructor(o: AccountStoreOptions) {
    this.local = o.local; this.session = o.session;
    this.now = o.now ?? Date.now;
    this.iterations = o.iterations ?? PBKDF2_ITERATIONS;
  }

  private read(): StoredAccount[] {
    const { list, fixed } = parseAccounts(this.local.getItem(ACCOUNTS_KEY));
    // conta antiga ganhou ID agora: grava para o ID não mudar na próxima leitura
    if (fixed) this.write(list);
    return list;
  }
  private write(list: StoredAccount[]): void { this.local.setItem(ACCOUNTS_KEY, JSON.stringify({ v: 1, accounts: list })); }

  async count(): Promise<number> { return this.read().length; }

  async register(i: RegisterInput): Promise<Result> {
    const email = cleanEmail(i.email);
    if (!email) return fail('email', 'Digite um e-mail válido (ex.: nome@gmail.com).');
    const nick = cleanName(i.nick);
    if (!nick) return fail('nick', `O apelido precisa ter de ${NAME_MIN} a ${NAME_MAX} letras, números, espaço, ponto, _ ou -.`);
    const pw = passwordProblem(i.password);
    if (pw) return fail('password', pw);
    if (i.password.normalize('NFKC') !== i.confirm.normalize('NFKC')) return fail('confirm', 'As duas senhas não são iguais.');
    const list = this.read();
    if (list.some((a) => a.email === email)) return fail('email', 'Este e-mail já tem conta. Use a aba Entrar.');
    if (list.some((a) => same(a.nick, nick))) return fail('nick', 'Este apelido já está em uso. Escolha outro.');
    const salt = randomHex(16);
    const acc: StoredAccount = {
      id: randomHex(16), tag: '', email, nick, salt, iter: this.iterations,
      hash: await hashPassword(i.password, salt, this.iterations), created: this.now(), sessions: [],
    };
    // relê: outra aba pode ter cadastrado enquanto o hash era calculado
    const fresh = this.read();
    if (fresh.some((a) => a.email === email)) return fail('email', 'Este e-mail já tem conta. Use a aba Entrar.');
    if (fresh.some((a) => same(a.nick, nick))) return fail('nick', 'Este apelido já está em uso. Escolha outro.');
    acc.tag = newTag(new Set(fresh.map((a) => a.tag)));
    fresh.push(acc);
    this.write(fresh);
    await this.startSession(acc.id, i.remember);
    return { ok: true, account: pub(acc) };
  }

  /** Entrar com e-mail OU apelido. A mensagem de erro não diz qual dos dois errou. */
  async login(identifier: string, password: string, remember: boolean): Promise<Result> {
    const id = identifier.trim();
    if (!id) return fail('login', 'Digite seu e-mail ou apelido.');
    if (!password) return fail('password', 'Digite sua senha.');
    const email = id.includes('@') ? cleanEmail(id) : null;
    const acc = this.read().find((a) => (email ? a.email === email : same(a.nick, id.replace(/\s+/g, ' '))));
    // sem conta: calcula um hash mesmo assim, para não responder mais rápido
    const hash = await hashPassword(password, acc?.salt ?? '00'.repeat(16), acc?.iter ?? this.iterations);
    if (!acc || !sameHex(hash, acc.hash)) return fail('login', 'E-mail/apelido ou senha incorretos.');
    await this.startSession(acc.id, remember);
    return { ok: true, account: pub(acc) };
  }

  private async startSession(accountId: string, remember: boolean): Promise<void> {
    const token = randomHex(32);
    const now = this.now();
    const list = this.read();
    const acc = list.find((a) => a.id === accountId);
    if (!acc) return;
    acc.sessions = [...acc.sessions.filter((s) => s.exp > now), { h: await sha256Hex(token), exp: now + (remember ? REMEMBER_MS : SHORT_MS) }].slice(-MAX_SESSIONS);
    this.write(list);
    const value = JSON.stringify({ id: accountId, token });
    // só um lugar guarda o token: entrar sem "lembrar" apaga o lembrado anterior
    this.clearTokens();
    (remember ? this.local : this.session).setItem(SESSION_KEY, value);
  }

  /** Token guardado num dos dois lugares (null se não houver ou estiver estragado). */
  private tokenIn(kv: KV): { id: string; token: string } | null {
    const raw = kv.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      if (typeof o.id === 'string' && typeof o.token === 'string' && /^[0-9a-f]{64}$/.test(o.token)) return { id: o.id, token: o.token };
    } catch { /* inválido */ }
    kv.removeItem(SESSION_KEY);
    return null;
  }

  private clearTokens(): void { this.session.removeItem(SESSION_KEY); this.local.removeItem(SESSION_KEY); }

  /** Conta logada agora (sessão válida e não vencida), ou null. */
  async current(): Promise<Account | null> {
    // primeiro a sessão desta aba/janela, depois a "lembrada"; um token vencido só apaga o próprio lugar
    for (const kv of [this.session, this.local]) {
      const t = this.tokenIn(kv);
      if (!t) continue;
      const acc = this.read().find((a) => a.id === t.id);
      const h = await sha256Hex(t.token);
      const now = this.now();
      if (acc && acc.sessions.some((s) => s.exp > now && sameHex(s.h, h))) return pub(acc);
      kv.removeItem(SESSION_KEY);
    }
    return null;
  }

  /** Sai da conta desta aba (a sessão desta janela, ou a lembrada se for ela que está valendo). */
  async logout(): Promise<void> {
    const kv = this.tokenIn(this.session) ? this.session : this.local;
    const t = this.tokenIn(kv);
    kv.removeItem(SESSION_KEY);
    if (!t) return;
    const h = await sha256Hex(t.token);
    const list = this.read();
    const acc = list.find((a) => a.id === t.id);
    if (!acc) return;
    acc.sessions = acc.sessions.filter((s) => !sameHex(s.h, h));
    this.write(list);
  }

  /** Todas as contas (só dados públicos). Usado pelos amigos na versão local. */
  directory(): Account[] { return this.read().map(pub); }

  /** Troca o apelido (mesmas regras do cadastro, sem repetir o de outra conta). */
  async rename(accountId: string, raw: string): Promise<Result> { return this.renameSync(accountId, raw); }

  renameSync(accountId: string, raw: string): Result {
    const nick = cleanName(raw);
    if (!nick) return fail('nick', `O apelido precisa ter de ${NAME_MIN} a ${NAME_MAX} letras, números, espaço, ponto, _ ou -.`);
    const list = this.read();
    const acc = list.find((a) => a.id === accountId);
    if (!acc) return fail('login', 'Conta não encontrada. Entre de novo.');
    if (list.some((a) => a.id !== accountId && same(a.nick, nick))) return fail('nick', 'Este apelido já está em uso. Escolha outro.');
    acc.nick = nick;
    this.write(list);
    return { ok: true, account: pub(acc) };
  }
}
