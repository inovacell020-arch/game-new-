// Coração do servidor: jogadores conectados, salas do lobby e partidas.
// Não sabe nada de rede (main.ts liga isto ao WebSocket): dá para testar direto.

import { randomBytes } from 'node:crypto';
import { findPlayer, mapById, modeById, type Player, type Room } from '../src/lobby/data';
import { cleanName } from '../src/lobby/profile';
import { changeRoomMap, createRoom, everyoneReady, joinRoom, leaveAll, setReady } from '../src/lobby/rooms';
import { isOnlineMode, PROTOCOL, RECONNECT_GRACE_S, type ClientMsg, type ServerMsg, type Side } from '../src/net/protocol';
import { loadMap } from './maps';
import { Match, type MatchHost } from './match';

export const LIMITS = { sessions: 64, rooms: 40 };

interface Session {
  id: string;
  token: string;
  name: string;
  level: number;
  /** conta (thread de contas): quando houver login */
  account: string | null;
  online: boolean;
  goneAt: number;
  send: ((m: ServerMsg) => void) | null;
}

/** quem tem conta liga aqui a verificação do token (thread de contas) */
export type AccountCheck = (token: string) => { id: string; nick: string } | null;

export class GameServer {
  private sessions = new Map<string, Session>();
  private byToken = new Map<string, Session>();
  private rooms: Room[] = [];
  private passwords = new Map<number, string>();
  private matches = new Map<number, Match>();
  private seq = 0;
  accountCheck: AccountCheck | null = null;
  /** duração das partidas em minutos (null = a do modo); para testar o fim da partida */
  matchMinutes: number | null = null;

  constructor(readonly now: () => number = () => Date.now()) {}

  // ------------------------------------------------------------ conexão

  /** nova conexão: devolve o id do jogador, ou null se o servidor estiver cheio */
  hello(m: Extract<ClientMsg, { t: 'hello' }>, send: (m: ServerMsg) => void): string | null {
    if (m.v !== PROTOCOL) { send({ t: 'error', msg: 'Versão do jogo diferente da do servidor. Atualize a página (Ctrl+F5).' }); return null; }
    let s = m.token ? this.byToken.get(m.token) : undefined;
    if (!s) {
      if (this.sessions.size >= LIMITS.sessions) { send({ t: 'error', msg: 'Servidor cheio.' }); return null; }
      s = { id: `j${++this.seq}`, token: randomBytes(18).toString('base64url'), name: 'Jogador', level: 1, account: null, online: true, goneAt: 0, send: null };
      this.sessions.set(s.id, s);
      this.byToken.set(s.token, s);
    }
    const acc = m.account && this.accountCheck ? this.accountCheck(m.account) : null;
    s.account = acc?.id ?? null;
    s.name = (acc ? cleanName(acc.nick) : null) ?? cleanName(m.name) ?? 'Jogador';
    s.level = Math.max(1, Math.min(90, Math.floor(m.level) || 1));
    s.online = true; s.goneAt = 0; s.send = send;
    send({ t: 'welcome', id: s.id, token: s.token, serverTime: this.now() });
    return s.id;
  }

  /** a conexão caiu: espera um pouco (o jogador pode estar só trocando de página) */
  bye(id: string, send: (m: ServerMsg) => void) {
    const s = this.sessions.get(id);
    if (!s || s.send !== send) return; // outra conexão já assumiu esta sessão
    s.online = false; s.goneAt = this.now(); s.send = null;
    this.matchOf(id)?.disconnected(id);
  }

  /** para a thread de contas: quem está online e onde */
  presenceOf(accountId: string): 'offline' | 'lobby' | 'room' | 'match' {
    for (const s of this.sessions.values()) {
      if (s.account !== accountId || !s.online) continue;
      if (this.matchOf(s.id)) return 'match';
      return this.roomOf(s.id) ? 'room' : 'lobby';
    }
    return 'offline';
  }

  get playersOnline() { let n = 0; for (const s of this.sessions.values()) if (s.online) n++; return n; }

  // ------------------------------------------------------------ mensagens

  handle(id: string, m: ClientMsg) {
    const s = this.sessions.get(id);
    if (!s) return;
    const reply = (msg: ServerMsg) => s.send?.(msg);
    switch (m.t) {
      case 'ping': reply({ t: 'pong', c: m.c, s: this.now() }); return;
      case 'rooms': reply({ t: 'rooms', rooms: this.rooms }); reply({ t: 'room', room: this.roomOf(id) ?? null }); return;
      case 'create': return this.create(s, m, reply);
      case 'join': return this.join(s, m, reply);
      case 'leave': return this.leave(s);
      case 'ready': {
        const r = this.roomOf(id);
        if (!r || r.playing) return;
        this.rooms = setReady(this.rooms, r.id, id, m.ready);
        this.changed();
        return;
      }
      case 'map': {
        const r = this.roomOf(id);
        if (!r || r.playing) return;
        if (!mapById(m.mapId)?.playable) { reply({ t: 'error', msg: 'Esse mapa ainda está em construção.' }); return; }
        this.rooms = changeRoomMap(this.rooms, r.id, m.mapId, id);
        this.changed();
        return;
      }
      case 'start': return this.start(s, reply);
      case 'enter': {
        const match = this.matches.get(m.room);
        if (!match || !match.has(id)) { reply({ t: 'error', msg: 'Essa partida não existe mais. Volte ao lobby.' }); return; }
        match.enter(id, m.loadout);
        return;
      }
      case 'quit': {
        // saiu da partida pela casinha: sai da partida e da sala
        this.leave(s);
        return;
      }
      default:
        this.matchOf(id)?.handle(id, m);
    }
  }

  private me(s: Session): Player { return { id: s.id, name: s.name, level: s.level, ready: false }; }
  roomOf(id: string) { return this.rooms.find((r) => findPlayer(r, id)); }
  private matchOf(id: string) { const r = this.roomOf(id); return r ? this.matches.get(r.id) : undefined; }

  private create(s: Session, m: Extract<ClientMsg, { t: 'create' }>, reply: (m: ServerMsg) => void) {
    if (this.matchOf(s.id)) return;
    if (!isOnlineMode(m.mode)) { reply({ t: 'error', msg: `${modeById(m.mode)?.name ?? 'Esse modo'} ainda não tem online. Use Equipe vs Equipe ou Todos contra Todos.` }); return; }
    if (!mapById(m.mapId)?.playable || !loadMap(m.mapId)) { reply({ t: 'error', msg: 'Esse mapa ainda está em construção. Por enquanto, só o Porto.' }); return; }
    if (this.rooms.length >= LIMITS.rooms) { reply({ t: 'error', msg: 'O servidor já tem salas demais. Entre numa delas.' }); return; }
    const res = createRoom(this.rooms, { name: m.name, mode: m.mode, mapId: m.mapId, maxPlayers: m.maxPlayers, password: m.password }, this.me(s));
    if (!res.ok) { reply({ t: 'error', msg: res.reason }); return; }
    this.rooms = res.rooms.map((r) => (r.id === res.room.id ? { ...r, ping: 0 } : r));
    // o número da sala pode ser reaproveitado: nunca herda a senha de uma sala antiga
    this.passwords.delete(res.room.id);
    if (m.password.trim()) this.passwords.set(res.room.id, m.password.trim());
    this.cleanup();
    this.changed();
  }

  private join(s: Session, m: Extract<ClientMsg, { t: 'join' }>, reply: (m: ServerMsg) => void) {
    if (this.matchOf(s.id)) return;
    const pass = this.passwords.get(m.room);
    if (pass !== undefined && m.password.trim() !== pass) { reply({ t: 'error', msg: m.password.trim() ? 'Senha errada.' : 'Essa sala pede senha.' }); return; }
    const res = joinRoom(this.rooms, m.room, this.me(s), pass ?? '');
    if (!res.ok) { reply({ t: 'error', msg: res.reason }); return; }
    this.rooms = res.rooms;
    this.cleanup();
    this.changed();
  }

  private leave(s: Session) {
    const match = this.matchOf(s.id);
    if (match) match.remove(s.id);
    if (!this.roomOf(s.id)) { s.send?.({ t: 'room', room: null }); return; }
    this.rooms = leaveAll(this.rooms, s.id);
    this.cleanup();
    this.changed();
    s.send?.({ t: 'room', room: null });
  }

  private start(s: Session, reply: (m: ServerMsg) => void) {
    const r = this.roomOf(s.id);
    if (!r || r.playing || r.host !== s.id) return;
    if (!everyoneReady(r)) { reply({ t: 'error', msg: 'Espere todos ficarem prontos.' }); return; }
    const map = loadMap(r.mapId);
    if (!map || !isOnlineMode(r.mode)) { reply({ t: 'error', msg: 'Esse mapa ainda está em construção.' }); return; }
    const seat = (p: Player, side: Side) => ({ id: p.id, name: p.name, level: p.level, side });
    const match = new Match(r.id, r.mode, map, [...r.teamA.map((p) => seat(p, 'A')), ...r.teamB.map((p) => seat(p, 'B'))], this.matchHost, this.matchMinutes ?? undefined);
    this.matches.set(r.id, match);
    this.rooms = this.rooms.map((x) => (x.id === r.id ? { ...x, playing: true } : x));
    this.changed();
    for (const p of [...r.teamA, ...r.teamB]) this.sessions.get(p.id)?.send?.({ t: 'launch', room: r.id, mapId: r.mapId, mode: r.mode });
  }

  private matchHost: MatchHost = {
    send: (id, m) => this.sessions.get(id)?.send?.(m),
    now: () => this.now(),
    ended: (match) => {
      this.matches.delete(match.roomId);
      // a sala volta a esperar; todo mundo precisa marcar pronto de novo
      this.rooms = this.rooms.map((r) => (r.id === match.roomId
        ? { ...r, playing: false, teamA: r.teamA.map((p) => ({ ...p, ready: false })), teamB: r.teamB.map((p) => ({ ...p, ready: false })) }
        : r));
      this.changed();
    },
  };

  /** apaga senhas e partidas de salas que sumiram */
  private cleanup() {
    const alive = new Set(this.rooms.map((r) => r.id));
    for (const id of this.passwords.keys()) if (!alive.has(id)) this.passwords.delete(id);
    for (const [id, m] of this.matches) if (!alive.has(id)) { m.finish(); this.matches.delete(id); }
  }

  /** avisa todo mundo que a lista de salas mudou */
  private changed() {
    for (const s of this.sessions.values()) {
      if (!s.send) continue;
      s.send({ t: 'rooms', rooms: this.rooms });
      s.send({ t: 'room', room: this.roomOf(s.id) ?? null });
    }
  }

  /** chamado ~20 vezes por segundo */
  tick() {
    const now = this.now();
    for (const m of [...this.matches.values()]) m.tick();
    // quem não voltou a tempo sai da sala e da partida
    for (const s of [...this.sessions.values()]) {
      if (s.online || now - s.goneAt < RECONNECT_GRACE_S * 1000) continue;
      if (this.roomOf(s.id)) this.leave(s);
      this.sessions.delete(s.id);
      this.byToken.delete(s.token);
    }
  }
}
