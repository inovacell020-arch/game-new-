// Uma partida online (Equipe vs Equipe ou Todos contra Todos).
// O servidor é o juiz: vida, abates, placar e o fim da partida ficam aqui.
// Cada tiro que o navegador diz ter acertado é conferido: a arma é a dele, a
// cadência é possível, o tiro sai de perto do olho dele, e voltando no tempo
// (o que ele via na tela) o raio pega mesmo no corpo do outro sem parede no meio.

import * as THREE from 'three';
import { hitTestBody, type HitZone } from '../src/core/bots';
import { GrenadeSim, type LiveGrenade } from '../src/core/grenades';
import { Health } from '../src/core/health';
import { PLAYER } from '../src/core/player';
import { GRENADES, WEAPONS, zoneDamage } from '../src/core/weapons';
import {
  MATCH_RULES, MAX_REWIND_MS, RESPAWN_S, r2, r3, vec,
  type ClientMsg, type Loadout, type NetPlayer, type OnlineMode, type ScoreLine, type ServerMsg, type Side, type SnapPlayer, type Vec3,
} from '../src/net/protocol';
import type { ServerMap } from './maps';

export interface Seat { id: string; name: string; level: number; side: Side }

/** o que a partida precisa de quem a criou */
export interface MatchHost {
  send(id: string, m: ServerMsg): void;
  /** partida acabou (o lobby devolve a sala para "esperando") */
  ended(m: Match): void;
  now(): number;
}

interface Sample { t: number; x: number; y: number; z: number; yaw: number; h: number }

const ASSIST_MIN = 25;

class MP {
  entered = false;
  connected = true;
  loadout: Loadout = { primary: '', secondary: '', grenades: [] };
  nades: string[] = [];
  readonly feet = new THREE.Vector3();
  vel: Vec3 = [0, 0, 0];
  yaw = 0; pitch = 0; h: number = PLAYER.stand; w = '';
  readonly health = new Health(100, 5, 12);
  respawnAt = 0;
  /** depois de renascer: ignora posições velhas até chegar uma perto do ponto de nascimento */
  awaitSpawn = false;
  lastSt = 0;
  history: Sample[] = [];
  fire = new Map<string, { tokens: number; at: number }>();
  /** quem causou dano nesta vida (para assistência) */
  damagers = new Map<string, number>();
  kills = 0; deaths = 0; assists = 0; headshots = 0;
  /** avisos de movimento impossível seguidos */
  strikes = 0;
  constructor(readonly seat: Seat) {}
  get alive() { return !this.health.dead && this.respawnAt === 0; }
  eye(out = new THREE.Vector3()) { return out.set(this.feet.x, this.feet.y + this.h - PLAYER.eye, this.feet.z); }
}

export class Match {
  readonly players = new Map<string, MP>();
  startedAt: number;
  endsAt: number;
  /** o relógio só começa quando o primeiro jogador entra (o mapa demora a montar) */
  private clockOn = false;
  readonly scoreLimit: number;
  score = { A: 0, B: 0 };
  over = false;
  private nades: GrenadeSim;
  /** quem jogou cada granada (guarda o time: o dono pode sair antes do estouro) */
  private nadeOwner = new Map<number, { id: string; side: Side }>();
  private lastTick: number;
  private tmp = new THREE.Vector3();
  private ray = new THREE.Ray();

  constructor(readonly roomId: number, readonly mode: OnlineMode, readonly map: ServerMap, seats: Seat[], private host: MatchHost, minutes: number = MATCH_RULES[mode].minutes) {
    for (const s of seats) this.players.set(s.id, new MP(s));
    this.startedAt = host.now();
    this.endsAt = this.startedAt + minutes * 60_000;
    this.scoreLimit = MATCH_RULES[mode].score;
    this.nades = new GrenadeSim(map.solid, map.bounds);
    this.lastTick = this.startedAt;
  }

  private get teams() { return this.mode === 'tdm'; }
  private enemies(a: MP, b: MP) { return a !== b && (!this.teams || a.seat.side !== b.seat.side); }
  private netPlayer(p: MP): NetPlayer { return { id: p.seat.id, name: p.seat.name, level: p.seat.level, side: p.seat.side }; }
  private broadcast(m: ServerMsg, except?: string) {
    for (const p of this.players.values()) if (p.entered && p.connected && p.seat.id !== except) this.host.send(p.seat.id, m);
  }

  has(id: string) { return this.players.has(id); }

  /** o navegador abriu o jogo e entrou na partida */
  enter(id: string, loadout: Loadout) {
    const p = this.players.get(id);
    if (!p || this.over) return;
    const okGun = (g: string, slot: 1 | 2) => WEAPONS[g]?.slot === slot;
    p.loadout = {
      primary: okGun(loadout.primary, 1) ? loadout.primary : 'rifle',
      secondary: okGun(loadout.secondary, 2) ? loadout.secondary : 'pistol',
      grenades: loadout.grenades.filter((g) => GRENADES[g]).slice(0, 4),
    };
    if (!this.clockOn) {
      this.clockOn = true;
      const len = this.endsAt - this.startedAt;
      this.startedAt = this.host.now(); this.endsAt = this.startedAt + len;
    }
    const first = !p.entered;
    p.entered = true; p.connected = true;
    if (first) this.spawn(p, false);
    this.host.send(id, {
      t: 'match', mode: this.mode, mapId: this.map.id, you: id, side: p.seat.side,
      players: [...this.players.values()].filter((o) => o.entered).map((o) => this.netPlayer(o)),
      endsAt: this.endsAt, score: this.score, spawn: vec(p.feet), scoreLimit: this.scoreLimit,
    });
    if (!p.alive) this.host.send(id, { t: 'hp', hp: 0 });
    this.host.send(id, { t: 'score', score: this.score, board: this.board() });
    if (first) this.broadcast({ t: 'joined', player: this.netPlayer(p) }, id);
  }

  /** caiu a conexão (pode voltar logo) */
  disconnected(id: string) { const p = this.players.get(id); if (p) p.connected = false; }

  /** saiu de vez */
  remove(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (!this.teams) this.ffaLeader();
    this.broadcast({ t: 'left', id });
    if (!this.over && this.players.size === 0) this.finish();
    else if (!this.over) this.broadcast({ t: 'score', score: this.score, board: this.board() });
  }

  handle(id: string, m: ClientMsg) {
    const p = this.players.get(id);
    if (!p || !p.entered || this.over) return;
    if (m.t === 'st') this.onState(p, m);
    else if (m.t === 'shot') this.onShot(p, m);
    else if (m.t === 'nade') this.onNade(p, m);
  }

  // ------------------------------------------------------------ movimento

  private onState(p: MP, m: Extract<ClientMsg, { t: 'st' }>) {
    if (!p.alive) return;
    const now = this.host.now();
    const [x, y, z] = m.p;
    if (p.awaitSpawn) {
      // mensagens que saíram antes do renascer ainda chegam: só aceita depois que ele estiver no lugar novo
      if (Math.hypot(x - p.feet.x, z - p.feet.z) > 3) return;
      p.awaitSpawn = false; // lastSt fica a hora do renascer: a folga cobre o tempo desde então
    }
    const dt = Math.min(1, Math.max(1 / 60, (now - p.lastSt) / 1000));
    const horiz = Math.hypot(x - p.feet.x, z - p.feet.z), vert = Math.abs(y - p.feet.y);
    const b = this.map.bounds;
    const inside = x > b.min.x - 1 && x < b.max.x + 1 && z > b.min.z - 1 && z < b.max.z + 1 && y >= -0.5 && y < b.max.y + 5;
    const ok = inside && horiz <= PLAYER.run * 1.35 * dt + 0.6 && vert <= 26 * dt + 0.8 && !this.insideWall(x, y, z, m.h);
    if (!ok) {
      // movimento impossível (atravessou parede, rápido demais): devolve para a última posição boa
      p.strikes++;
      if (p.strikes <= 3 || p.strikes % 10 === 0) this.host.send(p.seat.id, { t: 'fix', p: vec(p.feet) });
      return;
    }
    p.strikes = 0;
    p.lastSt = now;
    p.feet.set(x, y, z);
    p.vel = m.v;
    p.yaw = m.yaw;
    p.pitch = THREE.MathUtils.clamp(m.pitch, -1.6, 1.6);
    p.h = THREE.MathUtils.clamp(m.h, PLAYER.crouch, PLAYER.stand);
    if (WEAPONS[m.w] || GRENADES[m.w]) p.w = m.w;
    p.history.push({ t: now, x, y, z, yaw: p.yaw, h: p.h });
    while (p.history.length && p.history[0].t < now - 1000) p.history.shift();
  }

  private insideWall(x: number, y: number, z: number, h: number) {
    // caixa um pouco menor que a do jogador: encostar na parede não conta
    const r = PLAYER.radius - 0.08, hh = THREE.MathUtils.clamp(h, PLAYER.crouch, PLAYER.stand) - 0.15;
    for (const c of this.map.solid) {
      if (x + r > c.min.x && x - r < c.max.x && z + r > c.min.z && z - r < c.max.z && y + 0.1 + hh > c.min.y && y + 0.1 < c.max.y) return true;
    }
    return false;
  }

  /** onde o jogador estava no tempo t (ms do servidor) */
  private at(p: MP, t: number): Sample {
    const h = p.history;
    if (!h.length || t >= h[h.length - 1].t) return { t, x: p.feet.x, y: p.feet.y, z: p.feet.z, yaw: p.yaw, h: p.h };
    if (t <= h[0].t) return h[0];
    let i = h.length - 1;
    while (i > 0 && h[i - 1].t > t) i--;
    const a = h[i - 1], b = h[i], k = (t - a.t) / Math.max(1, b.t - a.t);
    return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: k < 0.5 ? a.yaw : b.yaw, h: a.h + (b.h - a.h) * k };
  }

  // ------------------------------------------------------------ tiros

  private onShot(p: MP, m: Extract<ClientMsg, { t: 'shot' }>) {
    if (!p.alive) return;
    const def = WEAPONS[m.w];
    if (!def || (m.w !== p.loadout.primary && m.w !== p.loadout.secondary)) return;
    const now = this.host.now();
    // cadência: fichas que enchem na velocidade da arma (um pouco de folga para a rede)
    const f = p.fire.get(m.w) ?? { tokens: 2, at: now };
    f.tokens = Math.min(2, f.tokens + ((now - f.at) / 1000) / (def.fireInterval * 0.85));
    f.at = now;
    p.fire.set(m.w, f);
    if (f.tokens < 1) return;
    f.tokens -= 1;
    // o tiro sai do olho dele (com folga para o atraso da rede)
    const origin = new THREE.Vector3(...m.o), eye = p.eye();
    if (origin.distanceTo(eye) > 1.6) return;
    const main = new THREE.Vector3(...m.d);
    if (Math.abs(main.length() - 1) > 0.02) return;
    main.normalize();
    this.broadcast({ t: 'fx', id: p.seat.id, w: m.w, o: m.o, d: [r3(main.x), r3(main.y), r3(main.z)] }, p.seat.id);
    if (!m.hits.length) return;
    // volta no tempo: o que ele via na tela (nunca mais que MAX_REWIND_MS)
    const rt = THREE.MathUtils.clamp(m.rt, now - MAX_REWIND_MS, now);
    const maxCone = (def.spread + def.moveSpread) * 2.5 + 0.03;
    const dir = new THREE.Vector3();
    for (const h of m.hits.slice(0, def.pellets)) {
      const t = this.players.get(h.id);
      if (!t || !t.alive || !this.enemies(p, t)) continue;
      dir.set(...h.d);
      if (Math.abs(dir.length() - 1) > 0.02) continue;
      dir.normalize();
      if (dir.angleTo(main) > maxCone) continue;
      const hit = this.bodyHit(origin, dir, t, rt, def.range);
      if (!hit) continue;
      // parede no meio? (as caixas que quebram não seguram tiro no servidor)
      const wall = this.map.walls.raycast(origin, dir, hit.distance);
      if (wall && wall.distance < hit.distance - 0.05) continue;
      this.damage(t, zoneDamage(m.w, hit.zone), p, hit.zone, m.w, origin, m.n);
      if (!t.alive) break; // morreu: os outros bagos não contam de novo
    }
  }

  /** raio contra o corpo do alvo no tempo t, com uma pequena folga de ±50 ms */
  private bodyHit(origin: THREE.Vector3, dir: THREE.Vector3, t: MP, rt: number, range: number) {
    this.ray.set(origin, dir);
    for (const dt of [0, -50, 50]) {
      const s = this.at(t, rt + dt);
      const hit = hitTestBody(this.ray, range, this.tmp.set(s.x, s.y, s.z), s.yaw, s.h);
      if (hit) return hit;
    }
    return null;
  }

  private damage(t: MP, amount: number, by: MP | null, zone: HitZone, w: string, from: THREE.Vector3, shot = -1) {
    if (!t.alive || amount <= 0) return;
    const killed = t.health.damage(amount);
    if (by && by !== t) t.damagers.set(by.seat.id, (t.damagers.get(by.seat.id) ?? 0) + amount);
    this.host.send(t.seat.id, { t: 'hurt', hp: Math.ceil(t.health.hp), from: vec(from) });
    if (by && by !== t) this.host.send(by.seat.id, { t: 'hit', zone, killed, n: shot });
    if (!killed) return;
    t.deaths++;
    t.respawnAt = this.host.now() + RESPAWN_S * 1000;
    const credit = by && by !== t ? by : null;
    if (credit) {
      credit.kills++;
      if (zone === 'head') credit.headshots++;
      if (this.teams) this.score[credit.seat.side]++;
      else this.ffaLeader();
    }
    for (const [id, dmg] of t.damagers) {
      const a = this.players.get(id);
      if (a && a !== credit && dmg >= ASSIST_MIN) a.assists++;
    }
    t.damagers.clear();
    this.broadcast({ t: 'kill', killer: credit?.seat.id ?? '', victim: t.seat.id, w, zone });
    this.broadcast({ t: 'score', score: this.score, board: this.board() });
    this.checkEnd();
  }

  // ------------------------------------------------------------ granadas

  private onNade(p: MP, m: Extract<ClientMsg, { t: 'nade' }>) {
    if (!p.alive) return;
    const def = GRENADES[m.g];
    const i = p.nades.indexOf(m.g);
    if (!def || i < 0) return;
    const pos = new THREE.Vector3(...m.p), vel = new THREE.Vector3(...m.v);
    if (pos.distanceTo(p.eye()) > 2 || vel.length() > 25) return;
    p.nades.splice(i, 1);
    const g = this.nades.throw(def, pos, vel);
    this.nadeOwner.set(g.id, { id: p.seat.id, side: p.seat.side });
    this.broadcast({ t: 'nade', id: p.seat.id, g: m.g, p: m.p, v: m.v }, p.seat.id);
  }

  private detonate = (g: LiveGrenade) => {
    const thrower = this.nadeOwner.get(g.id);
    this.nadeOwner.delete(g.id);
    const owner = thrower ? this.players.get(thrower.id) ?? null : null;
    if (g.def.kind !== 'frag') return; // luz e fumaça: cada navegador mostra o efeito
    const r = g.def.radius + 0.5;
    const from = g.pos.clone().setY(Math.max(g.pos.y, 0.6));
    const eye = new THREE.Vector3(), dir = new THREE.Vector3();
    for (const t of this.players.values()) {
      if (!t.alive || !t.entered) continue;
      // fogo amigo desligado no Equipe vs Equipe (a própria granada ainda machuca)
      if (thrower && t.seat.id !== thrower.id && this.teams && t.seat.side === thrower.side) continue;
      const dist = t.eye(eye).distanceTo(from);
      if (dist > r) continue;
      dir.copy(eye).sub(from);
      const len = dir.length();
      if (len > 1e-3) {
        const wall = this.map.walls.raycast(from, dir.divideScalar(len), len);
        if (wall && wall.distance < len - 0.05) continue;
      }
      this.damage(t, g.def.damage * 0.85 * (1 - dist / r), owner, 'torso', g.def.id, g.pos);
    }
  };

  // ------------------------------------------------------------ tempo

  private spawn(p: MP, notify = true) {
    // ponto de nascimento mais longe dos inimigos vivos
    // (sem inimigo vivo: longe de quem já está no mapa, para ninguém nascer em cima do outro)
    let best = this.map.spawns[0], bestD = -1;
    const others = [...this.players.values()].filter((o) => o !== p && o.entered && o.alive);
    const foes = others.filter((o) => this.enemies(p, o));
    const ref = foes.length ? foes : others;
    for (const s of this.map.spawns) {
      let near = Infinity;
      for (const o of ref) near = Math.min(near, o.feet.distanceTo(s));
      if (near > bestD) { bestD = near; best = s; }
    }
    p.feet.copy(best);
    p.vel = [0, 0, 0];
    p.health.reset();
    p.respawnAt = 0;
    p.nades = [...p.loadout.grenades];
    p.fire.clear();
    p.history = [];
    p.damagers.clear();
    p.awaitSpawn = true;
    p.lastSt = this.host.now();
    if (notify) this.host.send(p.seat.id, { t: 'spawn', p: vec(p.feet) });
  }

  tick() {
    if (this.over) return;
    const now = this.host.now(), dt = Math.min(0.25, (now - this.lastTick) / 1000);
    this.lastTick = now;
    for (const p of this.players.values()) {
      if (!p.entered) continue;
      if (p.respawnAt && now >= p.respawnAt) this.spawn(p);
      else if (p.alive) {
        const before = Math.ceil(p.health.hp);
        p.health.update(dt);
        const after = Math.ceil(p.health.hp);
        if (after !== before && after % 10 === 0) this.host.send(p.seat.id, { t: 'hp', hp: after });
      }
    }
    this.nades.update(dt, { detonate: this.detonate });
    if (now >= this.endsAt) { this.finish(); return; }
    const ps: SnapPlayer[] = [];
    for (const p of this.players.values()) {
      if (!p.entered || !p.connected) continue;
      ps.push({ id: p.seat.id, p: vec(p.feet), yaw: r3(p.yaw), pitch: r2(p.pitch), h: r2(p.h), alive: p.alive, w: p.w });
    }
    this.broadcast({ t: 'snap', s: now, ps });
  }

  board(): ScoreLine[] {
    return [...this.players.values()].filter((p) => p.entered)
      .map((p) => ({ id: p.seat.id, name: p.seat.name, side: p.seat.side, kills: p.kills, deaths: p.deaths, assists: p.assists, headshots: p.headshots, level: p.seat.level }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists);
  }

  /** Todos contra Todos: o placar de cima mostra os abates de quem lidera */
  private ffaLeader() { this.score.A = Math.max(0, ...[...this.players.values()].map((p) => p.kills)); }

  private checkEnd() {
    const top = this.teams ? Math.max(this.score.A, this.score.B) : Math.max(0, ...[...this.players.values()].map((p) => p.kills));
    if (top >= this.scoreLimit) this.finish();
  }

  finish() {
    if (this.over) return;
    this.over = true;
    const board = this.board();
    let winner: string;
    if (this.teams) winner = this.score.A > this.score.B ? 'A' : this.score.B > this.score.A ? 'B' : 'draw';
    else winner = board.length && (board.length < 2 || board[0].kills > board[1].kills) ? board[0].id : 'draw';
    const seconds = Math.round((this.host.now() - this.startedAt) / 1000);
    this.broadcast({ t: 'end', winner, score: this.score, board, seconds });
    this.host.ended(this);
  }
}
