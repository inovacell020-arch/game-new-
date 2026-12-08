import { describe, expect, it } from 'vitest';
import { AccountStore, type Account, type KV } from '../src/account/accounts';
import { LocalFriends, MAX_FRIENDS } from '../src/account/friends';
import { OWNER_KEY } from '../src/account/profileData';
import { PROGRESS_KEY } from '../src/progression/store';

const mem = (): KV => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

async function world(n = 3) {
  const local = mem();
  const store = new AccountStore({ local, session: mem(), iterations: 1000 });
  const accs: Account[] = [];
  for (let i = 0; i < n; i++) {
    const r = await store.register({ email: `p${i}@x.com`, nick: ['Biel', 'Ana', 'Bianca', 'Davi'][i] ?? `P${i}`, password: 'segredo1', confirm: 'segredo1', remember: true });
    if (!r.ok) throw new Error(r.message);
    accs.push(r.account);
  }
  // cada um "logado" na sua própria visão
  const as = (a: Account) => new LocalFriends(store, local, async () => a);
  return { local, store, accs, as };
}

describe('amigos (versão local)', () => {
  it('pedido por ID, aparece em pendentes dos dois lados, aceitar vira amigo dos dois', async () => {
    const { accs: [biel, ana], as } = await world();
    const B = as(biel), A = as(ana);
    expect(await B.me()).toEqual({ id: biel.tag, nick: 'Biel' });
    expect(await B.sendRequest(`#${ana.tag}`)).toEqual({ ok: true });
    expect((await B.pending()).outgoing.map((p) => p.nick)).toEqual(['Ana']);
    expect((await A.pending()).incoming.map((p) => p.id)).toEqual([biel.tag]);
    expect(await B.sendRequest(ana.tag)).toMatchObject({ ok: false, reason: expect.stringContaining('já enviado') });
    await A.accept(biel.tag);
    expect((await A.friends()).map((p) => p.nick)).toEqual(['Biel']);
    expect((await B.friends()).map((p) => p.nick)).toEqual(['Ana']);
    expect(await A.pending()).toEqual({ incoming: [], outgoing: [] });
    expect(await B.sendRequest(ana.tag)).toMatchObject({ ok: false, reason: expect.stringContaining('já são amigos') });
    await B.remove(ana.tag);
    expect(await A.friends()).toEqual([]);
  });
  it('recusar some o pedido; pedido cruzado vira amizade direto', async () => {
    const { accs: [biel, ana], as } = await world();
    const B = as(biel), A = as(ana);
    await B.sendRequest(ana.tag);
    await A.decline(biel.tag);
    expect((await B.pending()).outgoing).toEqual([]);
    await B.sendRequest(ana.tag);
    expect(await A.sendRequest(biel.tag)).toEqual({ ok: true });
    expect((await B.friends()).map((p) => p.id)).toEqual([ana.tag]);
  });
  it('erros: ID inexistente, próprio ID, lista cheia', async () => {
    const { accs: [biel], as } = await world(1);
    const B = as(biel);
    expect(await B.sendRequest('99999999')).toMatchObject({ ok: false });
    expect(await B.sendRequest('abc')).toMatchObject({ ok: false });
    expect(await B.sendRequest(biel.tag)).toMatchObject({ ok: false, reason: expect.stringContaining('próprio') });
    expect(MAX_FRIENDS).toBeGreaterThan(0);
  });
  it('busca por parte do apelido (sem acento/maiúscula) ou ID exato, nunca mostra você mesmo', async () => {
    const { accs: [biel, , bianca], as } = await world(4);
    const B = as(biel);
    expect((await B.search('bi')).map((p) => p.nick)).toEqual(['Bianca']);
    expect((await B.search('A')).length).toBe(0); // 1 letra: não busca
    expect((await B.search('an')).map((p) => p.nick).sort()).toEqual(['Ana', 'Bianca']);
    expect((await B.search(bianca.tag)).map((p) => p.nick)).toEqual(['Bianca']);
    expect(await B.search(biel.tag)).toEqual([]);
  });
  it('nível vem da patente de cada conta; onChange avisa mudanças', async () => {
    const { local, accs: [biel, ana], as } = await world();
    local.setItem(OWNER_KEY, ana.id);
    local.setItem(PROGRESS_KEY, JSON.stringify({ xp: 18_800 }));
    const B = as(biel);
    let calls = 0;
    const stop = B.onChange(() => calls++);
    await B.sendRequest(ana.tag);
    expect(calls).toBe(1);
    stop();
    await B.decline(ana.tag);
    expect(calls).toBe(1);
    expect((await B.search(ana.tag))[0]).toMatchObject({ level: 10, online: false });
  });
  it('dados de amigos corrompidos não quebram', async () => {
    const { local, accs: [biel], as } = await world(1);
    local.setItem('sfbr-amigos-v1', '{lixo');
    expect(await as(biel).friends()).toEqual([]);
  });
});

describe('limite de amigos', () => {
  it('aceitar não passa do máximo', async () => {
    const { local, accs: [biel, ana], as } = await world(2);
    const links = Array.from({ length: MAX_FRIENDS }, (_, i) => ({ a: ana.id, b: `fake${i}`, s: 'friends' }));
    links.push({ a: biel.id, b: ana.id, s: 'pending' });
    local.setItem('sfbr-amigos-v1', JSON.stringify({ v: 1, links }));
    await expect(as(ana).accept(biel.tag)).rejects.toThrow(/cheia/);
    expect((await as(biel).pending()).outgoing.length).toBe(1);
  });
});
