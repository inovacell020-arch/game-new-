// Amigos: lista, busca por apelido ou ID, pedidos pendentes.
//
// A tela (painel Amigos do lobby) usa só a interface FriendsApi. Por enquanto a versão
// é LOCAL: funciona entre contas criadas NESTE navegador (dá para testar com 2 contas).
// Quando o servidor do modo online existir, friendsApi() passa a devolver a versão que
// fala com ele (/api/friends), com a mesma interface, e "online" passa a ser de verdade.

import { parseProgress, PROGRESS_KEY } from '../progression/store';
import { rankInfo } from '../progression/xp';
import { cleanTag, type Account, type AccountStore, type KV } from './accounts';
import { accountsApi, RemoteAccounts } from './remote';
import { OWNER_KEY, stashKey } from './profileData';

/** Um jogador como aparece nas listas. id = ID público de 8 dígitos. */
export interface PlayerCard {
  id: string; nick: string; level: number; online: boolean;
  /** onde está (só com servidor): no lobby, numa sala ou jogando */
  where?: 'lobby' | 'room' | 'match';
}

export type SendResult = { ok: true } | { ok: false; reason: string };

export interface FriendsApi {
  me(): Promise<{ id: string; nick: string }>;
  friends(): Promise<PlayerCard[]>;
  /** apelido (parte dele, 2+ letras) ou ID exato (com ou sem #) */
  search(q: string): Promise<PlayerCard[]>;
  pending(): Promise<{ incoming: PlayerCard[]; outgoing: PlayerCard[] }>;
  sendRequest(id: string): Promise<SendResult>;
  /** rejeita (com mensagem em português) se a lista de um dos dois estiver cheia */
  accept(id: string): Promise<void>;
  /** recusa o pedido recebido (ou cancela o enviado) */
  decline(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** avisa quando algo muda (pedido novo, aceito, outra aba). Devolve a função para parar. */
  onChange(cb: () => void): () => void;
}

export const FRIENDS_KEY = 'sfbr-amigos-v1';
export const MAX_FRIENDS = 100;
const SEARCH_LIMIT = 20;

/** a pediu b (pending) ou os dois são amigos (friends). Ids internos das contas. */
interface Link { a: string; b: string; s: 'pending' | 'friends' }

function parseLinks(raw: string | null): Link[] {
  if (!raw) return [];
  try {
    const d = JSON.parse(raw) as { links?: unknown };
    if (!Array.isArray(d?.links)) return [];
    return d.links.filter((l): l is Link => !!l && typeof l === 'object'
      && typeof (l as Link).a === 'string' && typeof (l as Link).b === 'string' && (l as Link).a !== (l as Link).b
      && ((l as Link).s === 'pending' || (l as Link).s === 'friends'));
  } catch { return []; }
}

const fold = (s: string) => s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');
const friendCount = (links: Link[], x: string) => links.filter((l) => l.s === 'friends' && (l.a === x || l.b === x)).length;
const between = (l: Link, x: string, y: string) => (l.a === x && l.b === y) || (l.a === y && l.b === x);

/** Lista de contas (só dados públicos). */
export interface Directory { directory(): Account[] }
/** Nível e presença de uma conta (o servidor sabe quem está online). */
export type CardInfo = (acc: Account) => Pick<PlayerCard, 'level' | 'online' | 'where'>;

/**
 * Regras dos amigos sobre um armazenamento chave/valor. No navegador (versão local) e
 * também no servidor do jogo (server/accounts.ts usa esta mesma classe por requisição).
 */
export class LocalFriends implements FriendsApi {
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly store: Directory,
    private readonly kv: KV,
    private readonly currentAccount: () => Promise<Account | null>,
    private readonly info?: CardInfo,
  ) {}

  private links(): Link[] { return parseLinks(this.kv.getItem(FRIENDS_KEY)); }
  private save(links: Link[]): void {
    this.kv.setItem(FRIENDS_KEY, JSON.stringify({ v: 1, links }));
    for (const cb of [...this.listeners]) cb();
  }

  private async mine(): Promise<Account> {
    const me = await this.currentAccount();
    if (!me) throw new Error('Entre na sua conta primeiro.');
    return me;
  }

  /** nível da patente: a conta logada usa a chave viva, as outras o que ficou guardado delas */
  private level(acc: Account): number {
    let raw: string | null;
    if (this.kv.getItem(OWNER_KEY) === acc.id) raw = this.kv.getItem(PROGRESS_KEY);
    else {
      try { raw = (JSON.parse(this.kv.getItem(stashKey(acc.id)) ?? '{}') as Record<string, string>)[PROGRESS_KEY] ?? null; } catch { raw = null; }
    }
    return rankInfo(parseProgress(typeof raw === 'string' ? raw : null).xp).level;
  }

  private card(acc: Account): PlayerCard {
    // local não tem como saber se outra pessoa está jogando: online vem com o servidor
    return { id: acc.tag, nick: acc.nick, ...(this.info?.(acc) ?? { level: this.level(acc), online: false }) };
  }

  private byTag(tag: string): Account | undefined {
    const t = cleanTag(tag);
    return t ? this.store.directory().find((a) => a.tag === t) : undefined;
  }

  private cards(ids: string[]): PlayerCard[] {
    const dir = new Map(this.store.directory().map((a) => [a.id, a]));
    return ids.map((id) => dir.get(id)).filter((a): a is Account => !!a).map((a) => this.card(a))
      .sort((x, y) => Number(y.online) - Number(x.online) || x.nick.localeCompare(y.nick, 'pt-BR'));
  }

  async me() { const m = await this.mine(); return { id: m.tag, nick: m.nick }; }

  async friends(): Promise<PlayerCard[]> {
    const me = await this.mine();
    return this.cards(this.links().filter((l) => l.s === 'friends' && (l.a === me.id || l.b === me.id)).map((l) => (l.a === me.id ? l.b : l.a)));
  }

  async search(q: string): Promise<PlayerCard[]> {
    const me = await this.mine();
    const dir = this.store.directory().filter((a) => a.id !== me.id);
    const tag = cleanTag(q);
    if (tag) return dir.filter((a) => a.tag === tag).map((a) => this.card(a));
    const needle = fold(q.trim());
    if (needle.length < 2) return [];
    return dir.filter((a) => fold(a.nick).includes(needle))
      .sort((x, y) => Number(fold(y.nick).startsWith(needle)) - Number(fold(x.nick).startsWith(needle)) || x.nick.localeCompare(y.nick, 'pt-BR'))
      .slice(0, SEARCH_LIMIT).map((a) => this.card(a));
  }

  async pending() {
    const me = await this.mine();
    const p = this.links().filter((l) => l.s === 'pending');
    return { incoming: this.cards(p.filter((l) => l.b === me.id).map((l) => l.a)), outgoing: this.cards(p.filter((l) => l.a === me.id).map((l) => l.b)) };
  }

  async sendRequest(id: string): Promise<SendResult> {
    const me = await this.mine();
    const other = this.byTag(id);
    if (!other) return { ok: false, reason: 'Nenhum jogador com esse ID.' };
    if (other.id === me.id) return { ok: false, reason: 'Esse é o seu próprio ID.' };
    const links = this.links();
    const link = links.find((l) => between(l, me.id, other.id));
    if (link?.s === 'friends') return { ok: false, reason: `Você e ${other.nick} já são amigos.` };
    if (link?.a === me.id) return { ok: false, reason: `Pedido já enviado para ${other.nick}. Aguarde a resposta.` };
    const count = (x: string) => friendCount(links, x);
    if (count(me.id) >= MAX_FRIENDS) return { ok: false, reason: `Sua lista já tem ${MAX_FRIENDS} amigos.` };
    if (count(other.id) >= MAX_FRIENDS) return { ok: false, reason: `A lista de ${other.nick} está cheia.` };
    // a outra pessoa já tinha pedido: os dois querem, então viram amigos
    if (link) link.s = 'friends';
    else links.push({ a: me.id, b: other.id, s: 'pending' });
    this.save(links);
    return { ok: true };
  }

  async accept(id: string): Promise<void> {
    const me = await this.mine();
    const other = this.byTag(id);
    if (!other) return;
    const links = this.links();
    const link = links.find((l) => l.s === 'pending' && l.a === other.id && l.b === me.id);
    if (!link) return;
    // lista cheia de um dos dois: o pedido fica pendente (a tela já avisa pelo limite ao enviar)
    if (friendCount(links, me.id) >= MAX_FRIENDS || friendCount(links, other.id) >= MAX_FRIENDS) throw new Error(`Lista de amigos cheia (máximo ${MAX_FRIENDS}).`);
    link.s = 'friends';
    this.save(links);
  }

  async decline(id: string): Promise<void> {
    const me = await this.mine();
    const other = this.byTag(id);
    if (!other) return;
    const links = this.links();
    const next = links.filter((l) => !(l.s === 'pending' && between(l, me.id, other.id)));
    if (next.length !== links.length) this.save(next);
  }

  async remove(id: string): Promise<void> {
    const me = await this.mine();
    const other = this.byTag(id);
    if (!other) return;
    const links = this.links();
    const next = links.filter((l) => !(l.s === 'friends' && between(l, me.id, other.id)));
    if (next.length !== links.length) this.save(next);
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    // outra aba do mesmo navegador (ex.: a outra conta de teste aceitou o pedido)
    const onStorage = (e: StorageEvent) => { if (e.key === FRIENDS_KEY || e.key === null) cb(); };
    if (typeof addEventListener === 'function') addEventListener('storage', onStorage);
    return () => {
      this.listeners.delete(cb);
      if (typeof removeEventListener === 'function') removeEventListener('storage', onStorage);
    };
  }
}

/** Amigos que conversam com o servidor do jogo (/api/friends). */
export class RemoteFriends implements FriendsApi {
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  constructor(private readonly call: <T>(method: string, path: string, body?: unknown) => Promise<T>) {}

  private changed() { for (const cb of [...this.listeners]) cb(); }

  me() { return this.call<{ id: string; nick: string }>('GET', '/api/friends/me'); }
  async friends() { return (await this.call<{ friends: PlayerCard[] }>('GET', '/api/friends')).friends; }
  async search(q: string) { return (await this.call<{ results: PlayerCard[] }>('GET', `/api/friends/search?q=${encodeURIComponent(q)}`)).results; }
  pending() { return this.call<{ incoming: PlayerCard[]; outgoing: PlayerCard[] }>('GET', '/api/friends/pending'); }
  async sendRequest(id: string) { const r = await this.call<SendResult>('POST', '/api/friends/request', { id }); if (r.ok) this.changed(); return r; }
  async accept(id: string) { await this.call('POST', '/api/friends/accept', { id }); this.changed(); }
  async decline(id: string) { await this.call('POST', '/api/friends/decline', { id }); this.changed(); }
  async remove(id: string) { await this.call('POST', '/api/friends/remove', { id }); this.changed(); }

  /** pedidos novos e quem ficou online: confere a cada 10 s enquanto o painel escuta */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    if (!this.timer) this.timer = window.setInterval(() => this.changed(), 10_000);
    return () => {
      this.listeners.delete(cb);
      if (!this.listeners.size) { clearInterval(this.timer); this.timer = 0; }
    };
  }
}

/** Escolhe a versão quando ela for conhecida (servidor ou local) sem a tela precisar esperar. */
class LazyFriends implements FriendsApi {
  constructor(private readonly pick: Promise<FriendsApi>) {}
  me() { return this.pick.then((f) => f.me()); }
  friends() { return this.pick.then((f) => f.friends()); }
  search(q: string) { return this.pick.then((f) => f.search(q)); }
  pending() { return this.pick.then((f) => f.pending()); }
  sendRequest(id: string) { return this.pick.then((f) => f.sendRequest(id)); }
  accept(id: string) { return this.pick.then((f) => f.accept(id)); }
  decline(id: string) { return this.pick.then((f) => f.decline(id)); }
  remove(id: string) { return this.pick.then((f) => f.remove(id)); }
  onChange(cb: () => void): () => void {
    let off: (() => void) | null = null, stopped = false;
    void this.pick.then((f) => { if (!stopped) off = f.onChange(cb); });
    return () => { stopped = true; off?.(); };
  }
}

let shared: FriendsApi | null = null;
/** Amigos da conta logada: no servidor do jogo quando a página veio dele, senão a versão local. */
export function friendsApi(): FriendsApi {
  return (shared ??= new LazyFriends(accountsApi().then((api) => {
    if (api instanceof RemoteAccounts) return new RemoteFriends((m, p, b) => api.call(m, p, b));
    let kv: KV;
    try { kv = localStorage; } catch { const m = new Map<string, string>(); kv = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; }
    const store = api as AccountStore;
    return new LocalFriends(store, kv, () => store.current());
  })));
}
