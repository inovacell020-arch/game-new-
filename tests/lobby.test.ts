import { describe, expect, it } from 'vitest';
import { MAPS, MODES, MY_ID, createMockRooms, isFull, mapById, roomCount, type Player, type Room } from '../src/lobby/data';
import { changeRoomMap, createRoom, filterRooms, joinRoom, leaveAll, quickMatch, setReady } from '../src/lobby/rooms';
import { DEFAULT_PROFILE, cleanName, loadProfile, saveProfile } from '../src/lobby/profile';
import { gameUrl, readLaunch } from '../src/lobby/launch';

const me: Player = { id: MY_ID, name: 'Eu', level: 5, ready: false };
const bot = (id: string, ready = true): Player => ({ id, name: id, level: 1, ready });
const room = (over: Partial<Room>): Room => ({
  id: 1, name: 'x', mode: 'tdm', mapId: 'porto', maxPlayers: 4, host: 'A',
  teamA: [bot('A')], teamB: [], locked: false, playing: false, ping: 50, ...over,
});

describe('dados', () => {
  it('salas de exemplo são sempre iguais para a mesma semente e válidas', () => {
    const a = createMockRooms(7), b = createMockRooms(7);
    expect(a).toEqual(b);
    for (const r of a) {
      const map = mapById(r.mapId)!;
      expect(map.modes).toContain(r.mode);
      expect(roomCount(r)).toBeGreaterThan(0);
      expect(roomCount(r)).toBeLessThanOrEqual(r.maxPlayers);
      const ids = [...r.teamA, ...r.teamB].map((p) => p.id);
      expect(ids).toContain(r.host);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
  it('todo modo tem pelo menos um mapa, e o Porto é jogável', () => {
    for (const m of MODES) expect(MAPS.some((x) => x.modes.includes(m.id))).toBe(true);
    expect(mapById('porto')?.playable).toBe(true);
  });
});

describe('salas', () => {
  it('entra na equipe com menos gente', () => {
    const res = joinRoom([room({})], 1, me);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.room.teamB.map((p) => p.id)).toEqual([MY_ID]);
  });
  it('recusa sala cheia, em jogo, inexistente e com senha sem senha', () => {
    const full = room({ maxPlayers: 2, teamB: [bot('B')] });
    expect(isFull(full)).toBe(true);
    expect(joinRoom([full], 1, me).ok).toBe(false);
    expect(joinRoom([room({ playing: true })], 1, me).ok).toBe(false);
    expect(joinRoom([room({})], 99, me).ok).toBe(false);
    expect(joinRoom([room({ locked: true })], 1, me).ok).toBe(false);
    expect(joinRoom([room({ locked: true })], 1, me, '1234').ok).toBe(true);
  });
  it('trocar de sala sai da anterior, e sala vazia some', () => {
    const created = createRoom([room({})], { name: 'Minha', mode: 'ffa', mapId: 'porto', maxPlayers: 4, password: '' }, me);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.room.host).toBe(MY_ID);
    expect(created.room.teamB).toEqual([]);
    const joined = joinRoom(created.rooms, 1, me);
    expect(joined.ok).toBe(true);
    if (joined.ok) expect(joined.rooms.some((r) => r.id === created.room.id)).toBe(false);
  });
  it('dono sai: o próximo vira dono', () => {
    const r = room({ teamB: [bot('B', false)] });
    expect(leaveAll([r], 'A')[0].host).toBe('B');
  });
  it('criar sala valida nome, modo do mapa e tamanho', () => {
    expect(createRoom([], { name: '   ', mode: 'tdm', mapId: 'porto', maxPlayers: 8, password: '' }, me).ok).toBe(false);
    expect(createRoom([], { name: 'a', mode: 'bomb', mapId: 'vila-aurora', maxPlayers: 8, password: '' }, me).ok).toBe(false);
    expect(createRoom([], { name: 'a', mode: 'tdm', mapId: 'porto', maxPlayers: 7, password: '' }, me).ok).toBe(false);
    const ok = createRoom([], { name: '  Sala   com  espaço  ', mode: 'tdm', mapId: 'porto', maxPlayers: 8, password: 'x' }, me);
    expect(ok.ok && ok.room.name).toBe('Sala com espaço');
    expect(ok.ok && ok.room.locked).toBe(true);
  });
  it('partida rápida prefere o mapa escolhido e ignora sala trancada, cheia ou em jogo', () => {
    const rooms = [
      room({ id: 1, mapId: 'mercado', ping: 10 }),
      room({ id: 2, mapId: 'porto', ping: 90 }),
      room({ id: 3, mapId: 'porto', ping: 5, locked: true }),
      room({ id: 4, mapId: 'porto', ping: 5, playing: true }),
    ];
    expect(quickMatch(rooms, 'tdm', 'porto')?.id).toBe(2);
    expect(quickMatch(rooms, 'bomb', 'porto')).toBeUndefined();
  });
  it('só o dono troca o mapa, e só para mapa com o modo', () => {
    const r = [room({})];
    expect(changeRoomMap(r, 1, 'mercado', 'Outro')[0].mapId).toBe('porto');
    expect(changeRoomMap(r, 1, 'mercado', 'A')[0].mapId).toBe('mercado');
    expect(changeRoomMap(r, 1, 'telhado', 'A')[0].mapId).toBe('porto'); // telhado não tem tdm
  });
  it('filtro por modo, cheias e busca', () => {
    const rooms = [room({ id: 1, name: 'Treino' }), room({ id: 2, mode: 'ffa', name: 'Outra' }), room({ id: 3, playing: true, name: 'Treino 2' })];
    expect(filterRooms(rooms, { mode: 'tdm', hideFull: false, query: '' }).map((r) => r.id)).toEqual([1, 3]);
    expect(filterRooms(rooms, { mode: 'all', hideFull: true, query: 'treino' }).map((r) => r.id)).toEqual([1]);
    expect(filterRooms(rooms, { mode: 'all', hideFull: false, query: '2' }).map((r) => r.id)).toEqual([2, 3]);
  });
  it('apelido igual ao de outro jogador não mexe no outro (usa id)', () => {
    const twin: Player = { ...me, name: 'A' }; // mesmo nome do dono da sala
    const res = joinRoom([room({})], 1, twin);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const after = leaveAll(res.rooms, MY_ID)[0];
    expect(after.teamA.map((p) => p.id)).toEqual(['A']);
    expect(after.host).toBe('A');
  });
  it('pronto muda só o jogador certo', () => {
    const r = setReady([room({})], 1, 'A', false);
    expect(r[0].teamA[0].ready).toBe(false);
  });
});

describe('perfil', () => {
  it('valida apelido', () => {
    expect(cleanName('  Bi  el ')).toBe('Bi el');
    expect(cleanName('ab')).toBeNull();
    expect(cleanName('<script>')).toBeNull();
    expect(cleanName('x'.repeat(17))).toBeNull();
  });
  it('dado salvo quebrado ou estranho volta ao padrão', () => {
    expect(loadProfile(null)).toEqual(DEFAULT_PROFILE);
    expect(loadProfile('{')).toEqual(DEFAULT_PROFILE);
    expect(loadProfile('"texto"')).toEqual(DEFAULT_PROFILE);
    const p = loadProfile(JSON.stringify({ name: 'ok', characterId: 'nao-existe', mode: 'bomb', mapId: 'vila-aurora', level: 999 }));
    expect(p.name).toBe(DEFAULT_PROFILE.name); // "ok" tem 2 letras
    expect(p.characterId).toBe(DEFAULT_PROFILE.characterId);
    expect(p).not.toHaveProperty('level'); // nível vem das patentes
    expect(p.mode).toBe('bomb');
    expect(mapById(p.mapId)!.modes).toContain('bomb'); // vila-aurora não tem bomba: trocou
  });
  it('salva e lê de volta', () => {
    const p = { ...DEFAULT_PROFILE, name: 'Biel', characterId: 'brasa', mode: 'ffa' as const, mapId: 'telhado' };
    expect(loadProfile(saveProfile(p))).toEqual(p);
  });
});

describe('abrir o jogo', () => {
  it('monta e lê o endereço', () => {
    const url = gameUrl({ mapId: 'porto', mode: 'tdm', roomId: 101 });
    expect(url).toBe('./index.html?mapa=porto&modo=tdm&sala=101');
    expect(readLaunch(url.split('?')[1])).toEqual({ mapId: 'porto', mode: 'tdm', roomId: 101 });
  });
  it('rejeita parâmetros estranhos', () => {
    expect(readLaunch('')).toBeNull();
    expect(readLaunch('mapa=porto&modo=xx&sala=1')).toBeNull();
    expect(readLaunch('mapa=telhado&modo=tdm&sala=1')).toBeNull();
    expect(readLaunch('mapa=porto&modo=tdm&sala=-3')).toBeNull();
  });
});

import { CATALOG, catalogEntry } from '../src/core/catalog';
import { DEFAULT_LOADOUT } from '../src/core/loadout';
import { CATEGORIES, equip, isEquipped, statBars, unequipGrenade, weaponsOf } from '../src/lobby/armory';
import { gunShape, gunSvg } from '../src/lobby/gunArt';

describe('armazém', () => {
  const base = () => ({ ...DEFAULT_LOADOUT, grenades: [...DEFAULT_LOADOUT.grenades] });
  it('toda arma do catálogo aparece em alguma categoria', () => {
    const shown = CATEGORIES.flatMap((c) => weaponsOf(c.cls).map((e) => e.id));
    expect(shown.sort()).toEqual(CATALOG.map((e) => e.id).sort());
  });
  it('equipa no espaço certo e ignora id desconhecido', () => {
    let l = equip(base(), 'smg-k5');
    expect(l.primary).toBe('smg-k5');
    l = equip(l, 'pistol-d50');
    expect(l.secondary).toBe('pistol-d50');
    expect(equip(l, 'nao-existe')).toBe(l);
    expect(isEquipped(l, 'smg-k5')).toBe(true);
    expect(isEquipped(l, 'rifle')).toBe(false);
  });
  it('granadas: no máximo 2, troca no espaço pedido, pode repetir', () => {
    let l = equip(base(), 'gren-smoke', 1);
    expect(l.grenades).toEqual(['gren-frag', 'gren-smoke']);
    l = equip(l, 'gren-smoke', 0);
    expect(l.grenades).toEqual(['gren-smoke', 'gren-smoke']);
    l = equip(l, 'gren-frag'); // sem espaço livre: troca a última
    expect(l.grenades).toHaveLength(2);
    expect(equip(l, 'gren-frag', 5)).toBe(l);
    l = unequipGrenade(unequipGrenade(l, 0), 0);
    expect(l.grenades).toEqual([]);
    expect(equip(l, 'gren-flash').grenades).toEqual(['gren-flash']);
  });
  it('barras de atributos ficam entre 0 e 1 e números são válidos', () => {
    for (const e of CATALOG) for (const b of statBars(e)) {
      expect(b.value).toBeGreaterThanOrEqual(0);
      expect(b.value).toBeLessThanOrEqual(1);
      expect(b.text).not.toMatch(/NaN|undefined/);
    }
  });
  it('toda arma tem desenho, e o desenho não tem NaN', () => {
    for (const e of CATALOG) {
      const svg = gunSvg(e);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    }
    expect(gunShape(catalogEntry('sniper-p338')!).scope).toBe(true);
  });
});

import { CATALOG as SHOP_CATALOG } from '../src/core/catalog';
import { crForMatch, SKINS, weaponPrice } from '../src/lobby/shop';
describe('loja (em breve)', () => {
  it('armas padrão são de graça; as outras têm aluguel < compra e venda < compra', () => {
    for (const e of SHOP_CATALOG) {
      const p = weaponPrice(e);
      if (p.starter) { expect(p.permanent).toBe(0); expect(p.sell).toBe(0); continue; }
      expect(p.rent[1]).toBeLessThan(p.rent[7]);
      expect(p.rent[7]).toBeLessThan(p.rent[30]);
      expect(p.rent[30]).toBeLessThan(p.permanent);
      expect(p.sell).toBeLessThan(p.permanent);
    }
    expect(weaponPrice(SHOP_CATALOG.find((e) => e.id === 'rifle')!).starter).toBe(true);
  });
  it('CR por partida: vitória > derrota, abandono = 0, bônus com teto', () => {
    expect(crForMatch({ result: 'win', minutes: 10, kills: 10 })).toBe(280);
    expect(crForMatch({ result: 'loss', minutes: 10, kills: 10 })).toBe(155);
    expect(crForMatch({ result: 'leave', minutes: 10, kills: 10 })).toBe(0);
    expect(crForMatch({ result: 'win', minutes: 60, kills: 999 })).toBe(25 * 20 + 150);
  });
  it('skins apontam para armas que existem, ids únicos', () => {
    for (const k of SKINS) expect(SHOP_CATALOG.some((e) => e.id === k.weapon)).toBe(true);
    expect(new Set(SKINS.map((k) => k.id)).size).toBe(SKINS.length);
  });
});

describe('volume da música', () => {
  it('padrão 50%, salva e valida', async () => {
    const { loadProfile: lp, saveProfile: sp } = await import('../src/lobby/profile');
    expect(lp(null).music).toBe(0.5);
    expect(lp(sp({ ...lp(null), music: 0.2 })).music).toBe(0.2);
    expect(lp(JSON.stringify({ music: 7 })).music).toBe(1);
    expect(lp(JSON.stringify({ music: 'alto' })).music).toBe(0.5);
  });
});

describe('amigos (exemplo)', () => {
  it('busca por apelido sem acento/maiúscula, por ID exato e com #', async () => {
    const { MockFriends, matchPlayers } = await import('../src/lobby/friendsMock');
    const mem = new Map<string, string>();
    const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) } as unknown as Storage;
    const api = new MockFriends(() => 'Eu', kv);
    const pool = await api.search('cara'); // Carcará, Capivara...
    expect(pool.some((p) => p.nick.startsWith('Carcará'))).toBe(true);
    const one = pool[0];
    expect((await api.search(one.id)).map((p) => p.id)).toEqual([one.id]);
    expect((await api.search(`#${one.id}`)).map((p) => p.id)).toEqual([one.id]);
    expect(matchPlayers(pool, 'a')).toEqual([]);
    const me = await api.me();
    expect(await api.sendRequest(me.id)).toEqual({ ok: false, reason: 'Esse é o seu próprio ID.' });
    api.dispose();
  });
  it('pedido: enviar, aceitar recebido, recusar e remover', async () => {
    const { MockFriends } = await import('../src/lobby/friendsMock');
    const mem = new Map<string, string>();
    const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) } as unknown as Storage;
    const api = new MockFriends(() => 'Eu', kv);
    const { incoming } = await api.pending();
    await api.accept(incoming[0].id);
    expect((await api.friends()).some((p) => p.id === incoming[0].id)).toBe(true);
    const stranger = (await api.search('arara'))[0];
    expect(await api.sendRequest(stranger.id)).toEqual({ ok: true });
    expect(await api.sendRequest(stranger.id)).toEqual({ ok: false, reason: 'Pedido já enviado.' });
    expect((await api.pending()).outgoing.map((p) => p.id)).toContain(stranger.id);
    await api.decline(stranger.id);
    expect((await api.pending()).outgoing).toEqual([]);
    await api.remove(incoming[0].id);
    expect((await api.friends()).some((p) => p.id === incoming[0].id)).toBe(false);
    api.dispose();
  });
});
