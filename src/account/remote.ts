// Contas no servidor do jogo (o mesmo programa do modo online, rodando num PC).
// Valem em qualquer PC que abrir o jogo por esse servidor. O navegador só guarda o
// token de sessão (nunca a senha): "lembrar login" no localStorage, senão no sessionStorage.

import { serverAvailable } from '../net/client';
import { AccountStore, type Account, type AccountsApi, type KV, type RegisterInput, type Result } from './accounts';

import { SERVER_SESSION_KEY } from './token';

export { SERVER_SESSION_KEY, serverToken } from './token';

const memory = (): KV => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
function browserKV(kind: 'localStorage' | 'sessionStorage'): KV {
  try { const s = globalThis[kind]; s.getItem('x'); return s; } catch { return memory(); }
}

export class RemoteAccounts implements AccountsApi {
  readonly remote = true;
  private me: Account | null = null;
  private checked = false;

  constructor(private readonly local: KV = browserKV('localStorage'), private readonly session: KV = browserKV('sessionStorage')) {}

  private token(): string | null {
    for (const kv of [this.session, this.local]) {
      const t = kv.getItem(SERVER_SESSION_KEY);
      if (t && /^[0-9a-f]{64}$/.test(t)) return t;
    }
    return null;
  }

  private keep(token: string, remember: boolean): void {
    this.session.removeItem(SERVER_SESSION_KEY); this.local.removeItem(SERVER_SESSION_KEY);
    (remember ? this.local : this.session).setItem(SERVER_SESSION_KEY, token);
  }

  /** Chamada à API do servidor. Erros viram Error com a mensagem do servidor (em português). */
  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    const t = this.token();
    if (t) headers.authorization = `Bearer ${t}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let r: Response;
    try {
      r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    } catch {
      throw new Error('Sem conexão com o servidor do jogo.');
    }
    const data = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) throw Object.assign(new Error(typeof data.erro === 'string' ? data.erro : `Erro do servidor (${r.status}).`), { status: r.status });
    return data as T;
  }

  async count(): Promise<number> {
    // sem resposta: abre em "Entrar" (quem volta não deve cair no cadastro)
    try { return (await this.call<{ contas: number }>('GET', '/api/auth/info')).contas; } catch { return 1; }
  }

  private async enter(path: string, body: unknown, remember: boolean): Promise<Result> {
    try {
      const r = await this.call<Result & { token?: string }>('POST', path, body);
      if (r.ok && r.token) { this.keep(r.token, remember); this.me = r.account; this.checked = true; }
      if (r.ok) return { ok: true, account: r.account };
      return r;
    } catch (e) {
      return { ok: false, field: 'login', message: (e as Error).message };
    }
  }

  register(i: RegisterInput): Promise<Result> { return this.enter('/api/auth/register', i, i.remember); }

  login(identifier: string, password: string, remember: boolean): Promise<Result> {
    return this.enter('/api/auth/login', { login: identifier, password, remember }, remember);
  }

  async current(): Promise<Account | null> {
    if (this.checked) return this.me;
    if (!this.token()) return null;
    try {
      this.me = (await this.call<{ account: Account }>('GET', '/api/auth/me')).account;
    } catch (e) {
      // só "sessão vencida" (401) esquece o token; servidor reiniciando ou sem rede: tenta de novo depois
      if ((e as { status?: number }).status === 401) { this.session.removeItem(SERVER_SESSION_KEY); this.local.removeItem(SERVER_SESSION_KEY); this.checked = true; }
      this.me = null;
      return null;
    }
    this.checked = true;
    return this.me;
  }

  async logout(): Promise<void> {
    try { await this.call('POST', '/api/auth/logout'); } catch { /* o token some daqui de qualquer jeito */ }
    this.session.removeItem(SERVER_SESSION_KEY); this.local.removeItem(SERVER_SESSION_KEY);
    this.me = null;
  }

  async rename(_accountId: string, nick: string): Promise<Result> {
    try {
      const r = await this.call<Result>('POST', '/api/auth/rename', { nick });
      if (r.ok) this.me = r.account;
      return r;
    } catch (e) { return { ok: false, field: 'nick', message: (e as Error).message }; }
  }

  /** O servidor mostra o nível da patente para os amigos (o progresso ainda fica no navegador). */
  async reportLevel(level: number): Promise<void> {
    try { await this.call('POST', '/api/auth/level', { level }); } catch { /* opcional */ }
  }
}

let picked: Promise<AccountsApi> | null = null;
/** Contas no servidor do jogo quando a página veio dele; senão, só neste navegador. */
export function accountsApi(): Promise<AccountsApi> {
  return (picked ??= serverAvailable().then((yes) => (yes ? new RemoteAccounts() : new AccountStore({ local: browserKV('localStorage'), session: browserKV('sessionStorage') }))));
}
