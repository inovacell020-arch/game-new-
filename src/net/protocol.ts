// Mensagens entre o navegador e o servidor do modo online (JSON pelo WebSocket).
// Sem DOM e sem three.js: o servidor (server/) e o jogo usam este mesmo arquivo.
//
// Quem manda é o servidor: ele guarda vida, abates, placar e confere cada tiro
// (o navegador só diz para onde atirou e quem acha que acertou).

import type { Room } from '../lobby/data';

export const PROTOCOL = 1;
/** caminho do WebSocket no servidor */
export const WS_PATH = '/ws';
/** quantas vezes por segundo o navegador manda a posição */
export const SEND_RATE = 30;
/** quantas fotos do mundo o servidor manda por segundo */
export const SNAP_RATE = 20;
/** atraso de desenho dos outros jogadores (ms): suaviza a rede */
export const INTERP_MS = 100;
/** até quanto tempo para trás o servidor volta para conferir um tiro (ms) */
export const MAX_REWIND_MS = 350;
/** segundos para renascer */
export const RESPAWN_S = 5;
/** segundos que o servidor espera alguém voltar (troca de página lobby → jogo) */
export const RECONNECT_GRACE_S = 60; // folga para PCs lentos montarem o mapa ao trocar do lobby para a partida
/** fim de partida: tempo e pontos */
export const MATCH_RULES = { tdm: { minutes: 10, score: 40 }, ffa: { minutes: 10, score: 30 } } as const;
export type OnlineMode = keyof typeof MATCH_RULES;
export const ONLINE_MODES: readonly string[] = Object.keys(MATCH_RULES);
export const isOnlineMode = (m: string): m is OnlineMode => ONLINE_MODES.includes(m);

/** time no online: A = Falcões, B = Serpentes (no Todos contra Todos todos ficam no A) */
export type Side = 'A' | 'B';

export type Vec3 = [number, number, number];

export interface Loadout { primary: string; secondary: string; grenades: string[] }

// ----------------------------------------------------------- navegador → servidor

export type ClientMsg =
  | { t: 'hello'; v: number; token?: string; name: string; level: number; account?: string }
  | { t: 'ping'; c: number }
  // lobby
  | { t: 'rooms' }
  | { t: 'create'; name: string; mode: string; mapId: string; maxPlayers: number; password: string }
  | { t: 'join'; room: number; password: string }
  | { t: 'leave' }
  | { t: 'ready'; ready: boolean }
  | { t: 'map'; mapId: string }
  | { t: 'start' }
  // partida
  | { t: 'enter'; room: number; loadout: Loadout }
  | { t: 'st'; p: Vec3; v: Vec3; yaw: number; pitch: number; h: number; w: string }
  | { t: 'shot'; w: string; o: Vec3; d: Vec3; rt: number; n: number; hits: { id: string; d: Vec3 }[] }
  | { t: 'nade'; g: string; p: Vec3; v: Vec3 }
  | { t: 'quit' };

// ----------------------------------------------------------- servidor → navegador

export interface NetPlayer {
  id: string;
  name: string;
  level: number;
  side: Side;
}

/** um jogador na foto do mundo */
export interface SnapPlayer {
  id: string;
  p: Vec3;
  yaw: number;
  pitch: number;
  h: number;
  alive: boolean;
  /** arma na mão (id do catálogo) */
  w: string;
}

export interface ScoreLine {
  id: string;
  name: string;
  side: Side;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  level: number;
}

export type ServerMsg =
  | { t: 'welcome'; id: string; token: string; serverTime: number }
  | { t: 'pong'; c: number; s: number }
  | { t: 'error'; msg: string }
  // lobby
  | { t: 'rooms'; rooms: Room[] }
  | { t: 'room'; room: Room | null }
  | { t: 'launch'; room: number; mapId: string; mode: string }
  // partida
  | { t: 'match'; mode: OnlineMode; mapId: string; you: string; side: Side; players: NetPlayer[]; endsAt: number; score: { A: number; B: number }; spawn: Vec3; scoreLimit: number }
  | { t: 'joined'; player: NetPlayer }
  | { t: 'left'; id: string }
  | { t: 'snap'; s: number; ps: SnapPlayer[] }
  | { t: 'fx'; id: string; w: string; o: Vec3; d: Vec3 }
  | { t: 'nade'; id: string; g: string; p: Vec3; v: Vec3 }
  /** n = número do tiro (o mesmo que o navegador mandou), para contar a precisão */
  | { t: 'hit'; zone: 'head' | 'torso' | 'arm' | 'leg'; killed: boolean; n: number }
  | { t: 'hurt'; hp: number; from: Vec3 }
  | { t: 'hp'; hp: number }
  | { t: 'kill'; killer: string; victim: string; w: string; zone: string }
  | { t: 'spawn'; p: Vec3 }
  | { t: 'fix'; p: Vec3 }
  | { t: 'score'; score: { A: number; B: number }; board: ScoreLine[] }
  | { t: 'end'; winner: Side | 'draw' | string; score: { A: number; B: number }; board: ScoreLine[]; seconds: number };

// ----------------------------------------------------------- validação (servidor)

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
export const isVec3 = (x: unknown, lim = 1e4): x is Vec3 =>
  Array.isArray(x) && x.length === 3 && x.every((n) => num(n) && Math.abs(n) <= lim);

/**
 * Confere o formato de uma mensagem do navegador. Devolve null se vier algo estranho
 * (o servidor nunca confia no que chega: campo faltando, tipo errado ou texto gigante).
 */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 8192) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  switch (m.t) {
    case 'hello':
      return num(m.v) && str(m.name, 40) && num(m.level) && (m.token === undefined || str(m.token, 64)) && (m.account === undefined || str(m.account, 256)) ? m as ClientMsg : null;
    case 'ping': return num(m.c) ? m as ClientMsg : null;
    case 'rooms': case 'leave': case 'start': case 'quit': return { t: m.t };
    case 'create':
      return str(m.name, 60) && str(m.mode, 10) && str(m.mapId, 30) && num(m.maxPlayers) && str(m.password, 40) ? m as ClientMsg : null;
    case 'join': return num(m.room) && str(m.password, 40) ? m as ClientMsg : null;
    case 'ready': return typeof m.ready === 'boolean' ? m as ClientMsg : null;
    case 'map': return str(m.mapId, 30) ? m as ClientMsg : null;
    case 'enter': {
      const l = m.loadout as Record<string, unknown> | undefined;
      return num(m.room) && !!l && str(l.primary, 30) && str(l.secondary, 30) && Array.isArray(l.grenades) && l.grenades.length <= 4 && l.grenades.every((g) => str(g, 30)) ? m as ClientMsg : null;
    }
    case 'st':
      return isVec3(m.p) && isVec3(m.v, 100) && num(m.yaw) && num(m.pitch) && num(m.h) && str(m.w, 30) ? m as ClientMsg : null;
    case 'shot':
      return str(m.w, 30) && isVec3(m.o) && isVec3(m.d, 2) && num(m.rt) && num(m.n) && Array.isArray(m.hits) && m.hits.length <= 12 &&
        m.hits.every((h: { id?: unknown; d?: unknown }) => !!h && str(h.id, 20) && isVec3(h.d, 2)) ? m as ClientMsg : null;
    case 'nade': return str(m.g, 30) && isVec3(m.p) && isVec3(m.v, 100) ? m as ClientMsg : null;
    default: return null;
  }
}

/** arredonda para mandar menos texto (centímetros e milirradianos bastam) */
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const vec = (v: { x: number; y: number; z: number }, round = r2): Vec3 => [round(v.x), round(v.y), round(v.z)];
