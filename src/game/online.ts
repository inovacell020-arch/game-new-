// Partida online no navegador: desenha os outros jogadores, manda a nossa
// posição e os tiros para o servidor e mostra placar, abates e fim de partida.
// Quem decide acerto, vida e placar é o servidor (server/match.ts).

import * as THREE from 'three';
import { hitTestBody, type HitZone } from '../core/bots';
import { PLAYER } from '../core/player';
import { TEAMS } from '../core/team';
import { GRENADES, WEAPONS, type WeaponDef } from '../core/weapons';
import type { PhysicsWorld } from '../core/physics';
import type { NetClient } from '../net/client';
import { INTERP_MS, SEND_RATE, r2, r3, vec, type NetPlayer, type ScoreLine, type ServerMsg, type Side, type SnapPlayer, type OnlineMode, type Vec3 } from '../net/protocol';
import type { Surface } from '../world/surfaces';
import { flashTexture, softRect } from '../world/textures';
import { shotSound, type TargetHit } from './arsenal';
import { OneBot, soldierMats, type Puppet } from './botView';
import type { Combat } from './combat';
import type { Effects } from './effects';
import type { Sfx } from './audio';
import './online.css';

const SIDE_TEAM: Record<Side, (typeof TEAMS)[number]> = { A: TEAMS[0], B: TEAMS[1] };
const FFA_COLOR = 0xffb020;
const ZONE_TEXT: Record<string, string> = { head: 'na cabeça', torso: '', arm: '', leg: '' };

interface Frame { s: number; x: number; y: number; z: number; yaw: number; pitch: number; h: number; alive: boolean }

/** outro jogador, desenhado com atraso de INTERP_MS para andar liso */
class Remote implements Puppet {
  alive = true;
  deadFor = 0;
  yaw = 0;
  pitch = 0;
  lastZone: HitZone = 'torso';
  firedThisFrame = false;
  readonly feet = new THREE.Vector3();
  readonly body = { height: PLAYER.stand as number, speed: 0, velocity: new THREE.Vector3() };
  frames: Frame[] = [];
  view: OneBot;
  tag: THREE.Sprite | null = null;
  weapon = '';
  constructor(public info: NetPlayer, view: OneBot) { this.view = view; }

  push(p: SnapPlayer, s: number) {
    this.frames.push({ s, x: p.p[0], y: p.p[1], z: p.p[2], yaw: p.yaw, pitch: p.pitch, h: p.h, alive: p.alive });
    if (this.frames.length > 40) this.frames.shift();
    this.weapon = p.w;
  }

  /** posição no tempo t do servidor */
  sample(t: number, dt: number) {
    const f = this.frames;
    if (!f.length) return;
    let a = f[0], b = f[0];
    for (let i = f.length - 1; i >= 0; i--) if (f[i].s <= t) { a = f[i]; b = f[Math.min(i + 1, f.length - 1)]; break; }
    const k = b.s > a.s ? THREE.MathUtils.clamp((t - a.s) / (b.s - a.s), 0, 1) : 0;
    const prevX = this.feet.x, prevZ = this.feet.z;
    this.feet.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
    const d = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    this.yaw = a.yaw + d * k;
    this.pitch = a.pitch + (b.pitch - a.pitch) * k;
    this.body.height = a.h + (b.h - a.h) * k;
    const alive = k < 0.5 ? a.alive : b.alive;
    if (alive && !this.alive) this.deadFor = 0;
    this.alive = alive;
    if (!alive) this.deadFor += dt;
    if (dt > 0) {
      this.body.velocity.set((this.feet.x - prevX) / dt, 0, (this.feet.z - prevZ) / dt);
      // nasceu em outro lugar: não é velocidade de verdade
      if (this.body.velocity.lengthSq() > 400) this.body.velocity.set(0, 0, 0);
      this.body.speed += (this.body.velocity.length() - this.body.speed) * Math.min(1, dt * 10);
    }
  }
}

export interface OnlineDeps {
  net: NetClient;
  roomId: number;
  scene: THREE.Scene;
  camera: THREE.Camera;
  physics: PhysicsWorld;
  combat: Combat;
  effects: Effects;
  sfx: Sfx;
  surfaces: ReadonlyMap<THREE.Box3, Surface>;
  /** granada de outro jogador: o jogo mostra o voo e o estouro */
  showNade(id: string, from: THREE.Vector3, vel: THREE.Vector3): void;
  /** confirmação de acerto do servidor (marcador na mira) */
  confirmedHit(zone: HitZone, killed: boolean, shot: number): void;
  notice(kicker: string, title: string): void;
  /** inimigo atirou sem supressor (o mini mapa mostra onde) */
  enemyShot?(id: string, from: THREE.Vector3): void;
  /** fim da partida: o jogo dá o XP e volta ao lobby */
  finished(end: Extract<ServerMsg, { t: 'end' }>, me: ScoreLine | undefined, result: 'win' | 'draw' | 'loss'): void;
}

interface PendingShot { w: string; o: Vec3; d: Vec3; rt: number; n: number; hits: { id: string; d: Vec3 }[] }

export class OnlineGame {
  readonly root = new THREE.Group();
  mode: OnlineMode = 'tdm';
  side: Side = 'A';
  started = false;
  over = false;
  /** a conexão caiu sozinha (servidor fechou ou rede caiu): sair não é abandono */
  lost = false;
  score = { A: 0, B: 0 };
  scoreLimit = 0;
  endsAt = 0;
  board: ScoreLine[] = [];
  private remotes = new Map<string, Remote>();
  private names = new Map<string, NetPlayer>();
  private mats: Record<'ally' | 'enemy', ReturnType<typeof soldierMats>>;
  private flash = flashTexture();
  private blob: THREE.Material;
  private sendT = 0;
  private shots: PendingShot[] = [];
  private current: PendingShot | null = null;
  private feetTmp = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private ray = new THREE.Ray();
  private el = {
    top: document.createElement('div'),
    feed: document.createElement('div'),
    board: document.createElement('div'),
    status: document.createElement('div'),
  };
  private lastTop = '';
  private off: () => void;

  constructor(private d: OnlineDeps) {
    this.mats = { ally: soldierMats(), enemy: soldierMats() };
    this.blob = new THREE.MeshBasicMaterial({ color: 0, alphaMap: softRect(), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    d.scene.add(this.root);
    this.el.top.id = 'on-top';
    this.el.feed.id = 'on-feed';
    this.el.board.id = 'on-board'; this.el.board.hidden = true;
    this.el.status.id = 'on-status';
    this.el.status.textContent = 'Conectando à partida...';
    document.body.append(this.el.top, this.el.feed, this.el.board, this.el.status);
    document.body.classList.add('online');
    this.off = d.net.on(this.onMsg);
    d.net.onClose = (why) => { this.lost = true; if (!this.over) this.status(`${why} Volte ao lobby e entre de novo.`); };
  }

  /** entra na partida com as armas escolhidas */
  enter(loadout: { primary: string; secondary: string; grenades: string[] }) {
    this.d.net.send({ t: 'enter', room: this.d.roomId, loadout });
  }

  get myId() { return this.d.net.id; }
  get net() { return this.d.net; }

  private status(text: string) { this.el.status.textContent = text; this.el.status.hidden = !text; }

  private colorOf(side: Side, enemy: boolean) {
    if (this.mode === 'ffa') return enemy ? FFA_COLOR : SIDE_TEAM.A.color;
    return SIDE_TEAM[side].color;
  }

  private isEnemy(p: NetPlayer) { return p.id !== this.myId && (this.mode === 'ffa' || p.side !== this.side); }

  private addRemote(p: NetPlayer) {
    this.names.set(p.id, p);
    if (p.id === this.myId || this.remotes.has(p.id)) return;
    const enemy = this.isEnemy(p);
    const m = enemy ? this.mats.enemy : this.mats.ally;
    const view = new OneBot(m, this.flash, this.blob);
    this.root.add(view.root);
    const r = new Remote(p, view);
    if (!enemy) {
      // nome em cima dos aliados (inimigo não tem nome: precisa achar)
      r.tag = nameTag(p.name, SIDE_TEAM[p.side].css);
      this.root.add(r.tag);
    }
    this.remotes.set(p.id, r);
  }

  private removeRemote(id: string) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.root.remove(r.view.root);
    if (r.tag) { this.root.remove(r.tag); r.tag.material.map?.dispose(); r.tag.material.dispose(); }
    this.remotes.delete(id);
  }

  private nameOf(id: string) { return id === this.myId ? 'Você' : this.names.get(id)?.name ?? '?'; }

  private onMsg = (m: ServerMsg) => {
    const c = this.d.combat;
    switch (m.t) {
      case 'match': {
        this.mode = m.mode; this.side = m.side; this.score = m.score; this.endsAt = m.endsAt; this.scoreLimit = m.scoreLimit;
        // cores: aliado com a cor do meu time, inimigo com a do outro (ou laranja no todos contra todos)
        const enemySide: Side = m.side === 'A' ? 'B' : 'A';
        paint(this.mats.ally, this.colorOf(m.side, false));
        paint(this.mats.enemy, this.colorOf(enemySide, true));
        for (const p of m.players) this.addRemote(p);
        if (!this.started) {
          this.started = true;
          c.serverRespawn(new THREE.Vector3(...m.spawn));
          const team = this.mode === 'tdm' ? `time ${SIDE_TEAM[m.side].name}` : 'cada um por si';
          this.d.notice(`${this.mode === 'tdm' ? 'Equipe vs Equipe' : 'Todos contra Todos'} · ${team}`, `Primeiro a ${m.scoreLimit} abates vence`);
        }
        this.status('');
        break;
      }
      case 'joined': this.addRemote(m.player); this.feed(`${m.player.name} entrou`); break;
      case 'left': this.feed(`${this.nameOf(m.id)} saiu`); this.removeRemote(m.id); this.names.delete(m.id); break;
      case 'snap':
        for (const p of m.ps) this.remotes.get(p.id)?.push(p, m.s);
        break;
      case 'fx': this.remoteShot(m.id, m.w, m.o, m.d); break;
      case 'nade': if (GRENADES[m.g]) this.d.showNade(m.g, new THREE.Vector3(...m.p), new THREE.Vector3(...m.v)); break;
      case 'hit': if (m.killed) c.kills++; this.d.confirmedHit(m.zone, m.killed, m.n); break;
      case 'hurt': c.setServerHealth(m.hp, new THREE.Vector3(...m.from), '...'); break;
      case 'hp': if (c.playerAlive) c.setServerHealth(m.hp, null); break;
      case 'spawn': c.serverRespawn(new THREE.Vector3(...m.p)); break;
      case 'fix': {
        // servidor recusou o movimento: volta para a última posição boa
        const p = this.d.physics.player, at = new THREE.Vector3(...m.p);
        p.feet.copy(at); p.prevFeet.copy(at); p.velocity.set(0, 0, 0);
        break;
      }
      case 'kill': {
        const r = this.remotes.get(m.victim);
        if (r) r.lastZone = (m.zone as HitZone) ?? 'torso';
        if (m.victim === this.myId) c.lastKiller = m.killer ? this.nameOf(m.killer) : 'você mesmo';
        const gun = WEAPONS[m.w]?.name ?? GRENADES[m.w]?.name ?? '';
        const who = m.killer ? this.nameOf(m.killer) : '';
        this.feed(m.killer ? `${who} ⟶ ${this.nameOf(m.victim)} · ${gun}${ZONE_TEXT[m.zone] ? ' ' + ZONE_TEXT[m.zone] : ''}` : `${this.nameOf(m.victim)} se explodiu`, m.killer === this.myId ? 'me' : m.victim === this.myId ? 'dead' : '');
        if (m.killer === this.myId) { this.d.notice(`Eliminado${m.zone === 'head' ? ' · tiro na cabeça' : ''}`, this.nameOf(m.victim)); }
        break;
      }
      case 'score': this.score = m.score; this.board = m.board; this.renderBoard(); break;
      case 'end': this.end(m); break;
      case 'error': this.status(m.msg); break;
    }
  };

  private feed(text: string, cls = '') {
    const line = document.createElement('div');
    line.textContent = text;
    if (cls) line.className = cls;
    this.el.feed.prepend(line);
    while (this.el.feed.children.length > 5) this.el.feed.lastElementChild!.remove();
    setTimeout(() => line.remove(), 6000);
  }

  /** tiro de outro jogador: som, clarão e onde a bala bateu */
  private remoteShot(id: string, w: string, o: Vec3, dir: Vec3) {
    const def = WEAPONS[w];
    if (!def) return;
    const from = new THREE.Vector3(...o), d = new THREE.Vector3(...dir).normalize();
    const eye = this.d.camera.position;
    this.d.sfx.shot(shotSound(def), from.distanceTo(eye), from);
    const r = this.remotes.get(id);
    if (r) r.firedThisFrame = true;
    // com supressor o tiro não entrega a posição no mini mapa
    if (r && !def.suppressed && this.isEnemy(r.info)) this.d.enemyShot?.(id, from);
    const muzzle = from.clone().addScaledVector(d, 0.9);
    this.d.effects.muzzle(muzzle, d, false);
    if (!def.suppressed) this.d.effects.flash(muzzle, 6, 0.05, 6, 0xffa850);
    // passou perto da cabeça: zune
    this.ray.set(from, d);
    const near = this.ray.distanceToPoint(eye);
    const along = eye.clone().sub(from).dot(d);
    if (near < 1.5 && along > 0) this.d.sfx.whiz(near, from.clone().addScaledVector(d, along), def.cls !== 'pistol' && def.cls !== 'smg');
    const hit = this.d.physics.raycast(from, d, def.range);
    if (hit) {
      const surface = hit.box ? this.d.surfaces.get(hit.box) ?? 'concrete' : 'concrete';
      this.d.effects.impact(surface, hit.point, hit.normal);
      const dist = hit.point.distanceTo(eye);
      if (dist < 25) this.d.sfx.impact(surface, dist, hit.point);
    }
  }

  /** tempo do servidor que estamos desenhando */
  private renderTime() { return this.d.net.serverNow() - INTERP_MS; }

  /** a arma disparou: começa a anotar o tiro (os bagos chegam por `targets`) */
  shot(def: WeaponDef, n: number) {
    if (!this.started || this.over) return;
    const cam = this.d.camera;
    cam.getWorldDirection(this.fwd);
    this.current = { w: def.id, o: vec(cam.getWorldPosition(new THREE.Vector3())), d: vec(this.fwd, r3), rt: Math.round(this.renderTime()), n, hits: [] };
    this.shots.push(this.current);
  }

  /** raio da nossa arma contra os outros jogadores (o servidor confere depois) */
  targets = (ray: THREE.Ray, maxDist: number): TargetHit | null => {
    let best: (TargetHit & { id: string }) | null = null;
    for (const [id, r] of this.remotes) {
      if (!r.alive || !this.isEnemy(r.info)) continue;
      const h = hitTestBody(ray, maxDist, r.feet, r.yaw, r.body.height);
      if (!h || (best && h.distance >= best.distance)) continue;
      best = { ...h, id, apply: () => false };
    }
    if (best && this.current) this.current.hits.push({ id: best.id, d: vec(ray.direction, r3) });
    return best;
  };

  /** aliados vivos (mini mapa): posição e para onde olham */
  *allies(): Generator<{ x: number; z: number; yaw: number }> {
    for (const r of this.remotes.values()) {
      if (r.alive && r.frames.length && !this.isEnemy(r.info)) yield { x: r.feet.x, z: r.feet.z, yaw: r.yaw };
    }
  }

  /** cada quadro: anda com os outros, manda nossa posição e os tiros */
  update(dt: number, me: { yaw: number; pitch: number; weapon: string }) {
    const t = this.renderTime();
    for (const r of this.remotes.values()) {
      r.sample(t, dt);
      r.view.update(r, dt, r.feet);
      r.firedThisFrame = false;
      if (r.tag) {
        r.tag.visible = r.alive && r.frames.length > 0;
        r.tag.position.set(r.feet.x, r.feet.y + r.body.height + 0.35, r.feet.z);
      }
    }
    for (const s of this.shots) this.d.net.send({ t: 'shot', ...s });
    this.shots.length = 0;
    this.current = null;
    this.sendT += dt;
    if (this.started && !this.over && this.d.combat.playerAlive && this.sendT >= 1 / SEND_RATE) {
      this.sendT = 0;
      const p = this.d.physics.player;
      this.feetTmp.copy(p.feet);
      this.d.net.send({ t: 'st', p: vec(this.feetTmp), v: vec(p.velocity), yaw: r3(me.yaw), pitch: r2(me.pitch), h: r2(p.height), w: me.weapon });
    }
    this.renderTop();
  }

  /** nossa granada saiu da mão: o servidor simula de novo e aplica o dano */
  threw(id: string, from: THREE.Vector3, vel: THREE.Vector3) {
    if (this.started && !this.over) this.d.net.send({ t: 'nade', g: id, p: vec(from), v: vec(vel) });
  }

  private renderTop() {
    const left = Math.max(0, Math.ceil((this.endsAt - this.d.net.serverNow()) / 1000));
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    let html: string;
    if (this.mode === 'tdm') {
      const mine = this.side, other: Side = mine === 'A' ? 'B' : 'A';
      html = `<span class="sc" style="--c:${SIDE_TEAM[mine].css}">${SIDE_TEAM[mine].name} <b>${this.score[mine]}</b></span><span class="clock">${clock}</span><span class="sc" style="--c:${SIDE_TEAM[other].css}"><b>${this.score[other]}</b> ${SIDE_TEAM[other].name}</span>`;
    } else {
      const meLine = this.board.find((b) => b.id === this.myId);
      html = `<span class="sc">Você <b>${meLine?.kills ?? 0}</b></span><span class="clock">${clock}</span><span class="sc">Líder <b>${this.score.A}</b> / ${this.scoreLimit}</span>`;
    }
    if (html !== this.lastTop) { this.el.top.innerHTML = html; this.lastTop = html; }
  }

  /** Tab: placar completo */
  showBoard(on: boolean) { this.el.board.hidden = !on && !this.over; }

  private renderBoard(title = '') {
    const rows = (list: ScoreLine[]) => list.map((l) =>
      `<tr class="${l.id === this.myId ? 'me' : ''}"><td>${esc(l.name)}</td><td>${l.kills}</td><td>${l.deaths}</td><td>${l.assists}</td><td>${l.headshots}</td></tr>`).join('');
    const head = '<tr><th>Jogador</th><th>Abates</th><th>Mortes</th><th>Assist.</th><th>Cabeça</th></tr>';
    let body: string;
    if (this.mode === 'tdm') {
      body = (['A', 'B'] as Side[]).map((s) => `<h3 style="color:${SIDE_TEAM[s].css}">${SIDE_TEAM[s].name} · ${this.score[s]}</h3><table>${head}${rows(this.board.filter((l) => l.side === s))}</table>`).join('');
    } else body = `<table>${head}${rows(this.board)}</table>`;
    this.el.board.innerHTML = `${title ? `<h2>${title}</h2>` : ''}${body}${this.over ? '<p class="back">Voltando ao lobby...</p>' : '<p class="hint">Segure Tab para ver o placar</p>'}`;
  }

  private end(m: Extract<ServerMsg, { t: 'end' }>) {
    if (this.over) return;
    this.over = true;
    this.score = m.score; this.board = m.board;
    let result: 'win' | 'draw' | 'loss';
    if (m.winner === 'draw') result = 'draw';
    else if (this.mode === 'tdm') result = m.winner === this.side ? 'win' : 'loss';
    else result = m.winner === this.myId ? 'win' : 'loss';
    this.renderBoard(result === 'win' ? 'VITÓRIA' : result === 'draw' ? 'EMPATE' : 'DERROTA');
    this.el.board.hidden = false;
    this.el.board.classList.add('end', result);
    this.d.finished(m, m.board.find((b) => b.id === this.myId), result);
  }

  /** saiu pela casinha no meio da partida */
  quit() { this.d.net.send({ t: 'quit' }); }

  dispose() {
    this.off();
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    this.d.scene.remove(this.root);
  }
}

function paint(m: ReturnType<typeof soldierMats>, hex: number) {
  m.band.emissive.setHex(hex);
  m.band.color.setHex(hex).multiplyScalar(0.3);
}

function esc(s: string) { return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); }

function nameTag(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '700 34px "Chakra Petch", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(text, 128, 32);
  g.fillStyle = color; g.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(1.2, 0.3, 1);
  s.renderOrder = 10;
  return s;
}
