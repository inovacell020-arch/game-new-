// Amigos de EXEMPLO (sem servidor ainda): mesmo formato que a parte de contas
// vai entregar (FriendsApi). Guarda no navegador; jogadores falsos gerados por
// semente. Quando as contas existirem, o lobby troca este mock pelo módulo real.

export interface PlayerCard { id: string; nick: string; level: number; online: boolean }
export type SendResult = { ok: true } | { ok: false; reason: string };

export interface FriendsApi {
  me(): Promise<{ id: string; nick: string }>;
  friends(): Promise<PlayerCard[]>;
  /** apelido (parte dele) ou ID exato */
  search(q: string): Promise<PlayerCard[]>;
  pending(): Promise<{ incoming: PlayerCard[]; outgoing: PlayerCard[] }>;
  sendRequest(id: string): Promise<SendResult>;
  accept(id: string): Promise<void>;
  decline(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  onChange(cb: () => void): () => void;
}

export const FRIENDS_KEY = 'sfbr-amigos-exemplo-v1';
const NAMES = ['Carcará', 'Pantera', 'Jaguar', 'Sabiá', 'Tatu', 'Furacão', 'Boto', 'Lobo-Guará', 'Gavião', 'Onça', 'Raposa', 'Tucano', 'Cobra', 'Trovoada', 'Capivara', 'Corisco', 'Mandacaru', 'Piranha', 'Sucuri', 'Arara'];

function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

/** ID de exemplo: 8 dígitos (o formato real vem da parte de contas). */
export function mockId(r: () => number): string { return String(10_000_000 + Math.floor(r() * 89_999_999)); }

const POOL: PlayerCard[] = (() => {
  const r = rng(77);
  return NAMES.map((n, i) => ({ id: mockId(r), nick: i % 3 === 0 ? `${n}BR` : n, level: 1 + Math.floor(r() * 60), online: r() < 0.4 }));
})();

interface State { myId: string; friends: string[]; incoming: string[]; outgoing: string[] }

/** Busca pura (testável): ID exato ou parte do apelido, sem diferenciar maiúsculas e acentos. */
export function matchPlayers(pool: PlayerCard[], q: string, excludeId = ''): PlayerCard[] {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const t = norm(q).replace(/^#/, '');
  if (t.length < 2) return [];
  if (/^\d{6,}$/.test(t)) return pool.filter((p) => p.id === t && p.id !== excludeId);
  return pool.filter((p) => p.id !== excludeId && norm(p.nick).includes(t)).slice(0, 20);
}

export class MockFriends implements FriendsApi {
  private st: State;
  private subs = new Set<() => void>();
  private timer = 0;

  constructor(private readonly nick: () => string, private readonly kv: Storage | null = typeof localStorage === 'undefined' ? null : localStorage) {
    this.st = this.load();
    // simulação: um pedido novo chega depois de um tempinho, e alguém aceita o seu
    this.timer = setTimeout(() => this.simulate(), 9000) as unknown as number;
  }

  private load(): State {
    try {
      const d = JSON.parse(this.kv?.getItem(FRIENDS_KEY) ?? 'null') as State | null;
      if (d && typeof d.myId === 'string' && [d.friends, d.incoming, d.outgoing].every(Array.isArray)) return d;
    } catch { /* dado ruim: recomeça */ }
    const r = rng(Date.now() & 0xffff);
    return { myId: mockId(r), friends: [POOL[0].id, POOL[4].id, POOL[7].id], incoming: [POOL[2].id, POOL[11].id], outgoing: [] };
  }

  private save(): void { try { this.kv?.setItem(FRIENDS_KEY, JSON.stringify(this.st)); } catch { /* cheio */ } this.subs.forEach((f) => f()); }
  private cards(ids: string[]): PlayerCard[] { return ids.map((id) => POOL.find((p) => p.id === id)).filter((p): p is PlayerCard => !!p); }

  private simulate(): void {
    const all = new Set([...this.st.friends, ...this.st.incoming, ...this.st.outgoing]);
    const nu = POOL.find((p) => !all.has(p.id));
    if (nu) this.st.incoming.push(nu.id);
    const out = this.st.outgoing.shift();
    if (out) this.st.friends.push(out);
    this.save();
  }

  async me() { return { id: this.st.myId, nick: this.nick() }; }
  async friends() { return this.cards(this.st.friends).sort((a, b) => Number(b.online) - Number(a.online) || a.nick.localeCompare(b.nick)); }
  async search(q: string) { return matchPlayers(POOL, q, this.st.myId); }
  async pending() { return { incoming: this.cards(this.st.incoming), outgoing: this.cards(this.st.outgoing) }; }

  async sendRequest(id: string): Promise<SendResult> {
    if (id === this.st.myId) return { ok: false, reason: 'Esse é o seu próprio ID.' };
    if (!POOL.some((p) => p.id === id)) return { ok: false, reason: 'Jogador não encontrado.' };
    if (this.st.friends.includes(id)) return { ok: false, reason: 'Vocês já são amigos.' };
    if (this.st.outgoing.includes(id)) return { ok: false, reason: 'Pedido já enviado.' };
    if (this.st.incoming.includes(id)) { await this.accept(id); return { ok: true }; } // ele já tinha pedido: vira amizade
    this.st.outgoing.push(id); this.save();
    return { ok: true };
  }

  async accept(id: string) {
    this.st.incoming = this.st.incoming.filter((x) => x !== id);
    if (!this.st.friends.includes(id)) this.st.friends.push(id);
    this.save();
  }

  async decline(id: string) { this.st.incoming = this.st.incoming.filter((x) => x !== id); this.st.outgoing = this.st.outgoing.filter((x) => x !== id); this.save(); }
  async remove(id: string) { this.st.friends = this.st.friends.filter((x) => x !== id); this.save(); }
  onChange(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  dispose() { clearTimeout(this.timer); this.subs.clear(); }
}
