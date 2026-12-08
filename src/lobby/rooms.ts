// Regras das salas, sem DOM e sem gráficos (testadas em tests/lobby.test.ts).
// Funções puras: recebem a lista e devolvem uma nova, nunca alteram a original.

import { findPlayer, isFull, mapById, modeById, roomCount, splitTeams, type ModeId, type Player, type Room } from './data';

export const ROOM_NAME_MAX = 24;

export interface RoomFilter {
  mode: ModeId | 'all';
  hideFull: boolean;
  query: string;
}

export function filterRooms(rooms: readonly Room[], f: RoomFilter): Room[] {
  const q = f.query.trim().toLocaleLowerCase('pt-BR');
  return rooms.filter((r) =>
    (f.mode === 'all' || r.mode === f.mode) &&
    (!f.hideFull || (!isFull(r) && !r.playing)) &&
    (!q || r.name.toLocaleLowerCase('pt-BR').includes(q) || String(r.id).includes(q)));
}

export type JoinResult = { ok: true; rooms: Room[]; room: Room } | { ok: false; reason: string };

/** Coloca o jogador na sala, na equipe com menos gente. */
export function joinRoom(rooms: readonly Room[], id: number, me: Player, password = ''): JoinResult {
  const room = rooms.find((r) => r.id === id);
  if (!room) return { ok: false, reason: 'Essa sala não existe mais.' };
  if (room.playing) return { ok: false, reason: 'A partida já começou. Espere acabar.' };
  if (isFull(room)) return { ok: false, reason: 'Sala cheia.' };
  // Sem servidor não há senha de verdade: aceitamos qualquer senha não vazia (provisório).
  if (room.locked && !password.trim()) return { ok: false, reason: 'Essa sala pede senha.' };
  const clean = leaveAll(rooms, me.id);
  const target = clean.find((r) => r.id === id)!;
  const teams = modeById(target.mode)?.teams ?? true;
  const player: Player = { ...me, ready: false };
  const joined: Room = !teams || target.teamA.length <= target.teamB.length
    ? { ...target, teamA: [...target.teamA, player] }
    : { ...target, teamB: [...target.teamB, player] };
  return { ok: true, room: joined, rooms: clean.map((r) => (r.id === id ? joined : r)) };
}

/** Tira o jogador (pelo id) de todas as salas e apaga salas que ficaram vazias. */
export function leaveAll(rooms: readonly Room[], playerId: string): Room[] {
  return rooms
    .map((r) => {
      if (!findPlayer(r, playerId)) return r;
      const teamA = r.teamA.filter((p) => p.id !== playerId), teamB = r.teamB.filter((p) => p.id !== playerId);
      // se o dono saiu, o próximo jogador vira dono
      const host = r.host === playerId ? (teamA[0] ?? teamB[0])?.id ?? '' : r.host;
      return { ...r, host, teamA, teamB };
    })
    .filter((r) => roomCount(r) > 0);
}

export interface NewRoom {
  name: string;
  mode: ModeId;
  mapId: string;
  maxPlayers: number;
  password: string;
}

export type CreateResult = { ok: true; rooms: Room[]; room: Room } | { ok: false; reason: string };

export function createRoom(rooms: readonly Room[], spec: NewRoom, me: Player): CreateResult {
  const name = spec.name.trim().replace(/\s+/g, ' ').slice(0, ROOM_NAME_MAX);
  if (!name) return { ok: false, reason: 'Dê um nome para a sala.' };
  const mode = modeById(spec.mode);
  if (!mode) return { ok: false, reason: 'Modo inválido.' };
  const map = mapById(spec.mapId);
  if (!map || !map.modes.includes(mode.id)) return { ok: false, reason: `O mapa não tem o modo ${mode.name}.` };
  if (!mode.sizes.includes(spec.maxPlayers)) return { ok: false, reason: 'Tamanho de sala inválido.' };
  const clean = leaveAll(rooms, me.id);
  const id = clean.reduce((max, r) => Math.max(max, r.id), 100) + 1;
  const room: Room = {
    id, name, mode: mode.id, mapId: map.id, maxPlayers: spec.maxPlayers, host: me.id,
    ...splitTeams([{ ...me, ready: false }], mode.teams),
    locked: spec.password.trim().length > 0, playing: false, ping: 8,
  };
  return { ok: true, room, rooms: [room, ...clean] };
}

/**
 * Partida rápida: a melhor sala aberta do modo escolhido.
 * Prefere o mapa escolhido, depois a sala mais cheia (começa antes), depois o menor ping.
 */
export function quickMatch(rooms: readonly Room[], mode: ModeId, mapId: string): Room | undefined {
  const open = rooms.filter((r) => r.mode === mode && !r.locked && !r.playing && !isFull(r));
  return open.sort((a, b) =>
    Number(b.mapId === mapId) - Number(a.mapId === mapId) ||
    roomCount(b) / b.maxPlayers - roomCount(a) / a.maxPlayers ||
    a.ping - b.ping)[0];
}

/** Troca o mapa da sala. Só o dono pode; pedido de outro jogador é ignorado. */
export function changeRoomMap(rooms: readonly Room[], id: number, mapId: string, byId: string): Room[] {
  return rooms.map((r) => {
    if (r.id !== id || r.host !== byId) return r;
    const map = mapById(mapId);
    return map && map.modes.includes(r.mode) ? { ...r, mapId } : r;
  });
}

export function setReady(rooms: readonly Room[], id: number, playerId: string, ready: boolean): Room[] {
  const upd = (list: Player[]) => list.map((p) => (p.id === playerId ? { ...p, ready } : p));
  return rooms.map((r) => (r.id === id ? { ...r, teamA: upd(r.teamA), teamB: upd(r.teamB) } : r));
}

/** Todos prontos (o dono não precisa marcar). */
export function everyoneReady(r: Room): boolean {
  return [...r.teamA, ...r.teamB].every((p) => p.ready || p.id === r.host);
}
