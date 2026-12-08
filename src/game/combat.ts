import * as THREE from 'three';
import { angleDiff, Bot, BOT, coverPointsFrom, openPoints, yawTo, type BotWorld, type HitZone, type PlayerView } from '../core/bots';
import { Health } from '../core/health';
import type { PhysicsWorld } from '../core/physics';
import { PLAYER } from '../core/player';
import { EXPLOSION_RADIUS } from '../world/destructibles';
import { softRect } from '../world/textures';
import type { Surface } from '../world/surfaces';
import { BotViews } from './botView';
import type { Effects } from './effects';
import type { Sfx } from './audio';
import type { TargetHit } from './arsenal';

// Combate de treino: 2 bots contra o jogador. Cuida da vida do jogador,
// dos tiros dos bots (acerto, erro que bate no cenário, zunido perto da
// cabeça), de explosões ferindo todo mundo e de morrer/reaparecer.

export const PLAYER_RESPAWN = 5;

export interface CombatUI {
  /** levou tiro vindo de from */
  damaged(from: THREE.Vector3, amount: number): void;
  /** matou um bot */
  killed(bot: Bot, zone: HitZone): void;
  playerDied(by: string): void;
  playerRespawned(): void;
}

export interface CombatDeps {
  physics: PhysicsWorld;
  colliders: THREE.Box3[];
  bounds: THREE.Box3;
  spawns: THREE.Vector3[];
  surfaces: ReadonlyMap<THREE.Box3, Surface>;
  effects: Effects;
  sfx: Sfx;
  camera: THREE.Camera;
  ui: CombatUI;
}

export class Combat {
  readonly bots: Bot[];
  readonly views: BotViews;
  readonly playerHealth = new Health(100, 5, 12);
  kills = 0;
  deaths = 0;
  /** false = sem bots (testes automáticos de outras partes) */
  enabled = true;
  /** online: a vida e o renascer do jogador vêm do servidor (sem regenerar nem renascer sozinho aqui) */
  remote = false;
  /** segundos até o jogador voltar (0 = vivo) */
  respawnIn = 0;
  lastKiller = '';
  /** um bot atirou (o mini mapa mostra onde) */
  onEnemyShot: ((key: string, from: THREE.Vector3) => void) | null = null;
  private world: BotWorld;
  private view: PlayerView = { eye: new THREE.Vector3(), feet: new THREE.Vector3(), alive: true, speed: 0, crouched: false };
  private ray = new THREE.Ray();
  private tmp = new THREE.Vector3();
  private seg = new THREE.Line3();
  private segP = new THREE.Vector3();
  private losDir = new THREE.Vector3();
  private smokes: { center: THREE.Vector3; radius: number; t: number; life: number }[] = [];

  constructor(private d: CombatDeps) {
    // visão dos bots: paredes e fumaça bloqueiam (explosões usam só as paredes)
    const los = (a: THREE.Vector3, b: THREE.Vector3) => !this.smokeBlocks(a, b) && this.wallLos(a, b);
    this.world = {
      los,
      colliders: d.colliders,
      waypoints: openPoints(d.colliders, d.bounds),
      coverPoints: coverPointsFrom(d.colliders, d.bounds),
    };
    const start = d.physics.player.feet;
    this.bots = [new Bot('Alfa', this.world, start, 'assault'), new Bot('Bravo', this.world, start, 'flank')];
    for (const b of this.bots) b.respawn(start);
    this.views = new BotViews(this.bots, softRect());
  }

  get playerAlive() { return !this.playerHealth.dead; }

  /** nenhuma parede entre a e b (fumaça não conta) */
  private wallLos(a: THREE.Vector3, b: THREE.Vector3) {
    const dir = this.losDir.copy(b).sub(a), len = dir.length();
    if (len < 1e-3) return true;
    const hit = this.d.physics.raycast(a, dir.divideScalar(len), len);
    return !hit || hit.distance >= len - 0.05;
  }

  /** raio do jogador contra os bots (o mais perto) */
  targets = (ray: THREE.Ray, maxDist: number): TargetHit | null => {
    if (!this.enabled) return null;
    let best: (TargetHit & { bot: Bot }) | null = null;
    for (const b of this.bots) {
      const h = b.hitTest(ray, maxDist);
      if (!h || (best && h.distance >= best.distance)) continue;
      best = {
        ...h, bot: b,
        apply: (damage, from) => {
          const killed = b.damage(damage, from, h.zone);
          if (killed) { this.kills++; this.d.ui.killed(b, h.zone); }
          return killed;
        },
      };
    }
    return best;
  };

  /** o jogador atirou: bots perto escutam */
  heardShot(pos: THREE.Vector3) { for (const b of this.bots) b.hear(pos); }

  /**
   * Explosão (barril ou granada): fere bots e jogador conforme a distância (parede protege).
   * Padrão = barril; a granada passa o próprio dano e raio.
   */
  explosion(center: THREE.Vector3, o: { damage?: number; radius?: number; by?: string } = {}) {
    if (!this.enabled) return;
    const r = (o.radius ?? EXPLOSION_RADIUS) + 0.5;
    const botDmg = o.damage ?? 170, playerDmg = o.damage ? o.damage * 0.85 : 120;
    const from = center.clone().setY(Math.max(center.y, 0.6));
    for (const b of this.bots) {
      if (!b.alive) continue;
      const chest = this.tmp.copy(b.body.feet).setY(b.body.feet.y + 1.1);
      const dist = chest.distanceTo(from);
      if (dist > r || !this.wallLos(from, chest)) continue;
      if (b.damage(botDmg * (1 - dist / r), center, 'torso')) { this.kills++; this.d.ui.killed(b, 'torso'); }
    }
    if (this.playerAlive) {
      const eye = this.d.camera.position;
      const dist = eye.distanceTo(from);
      if (dist <= r && this.wallLos(from, eye)) this.hurtPlayer(playerDmg * (1 - dist / r), center, o.by ?? 'explosão');
    }
  }

  /** granada de luz: cega os bots que estão perto, com visão livre (olhando para ela: mais tempo) */
  flashbang(center: THREE.Vector3, radius: number) {
    if (!this.enabled) return;
    for (const b of this.bots) {
      if (!b.alive) continue;
      const to = this.tmp.copy(center).sub(b.eye);
      const dist = to.length();
      if (dist > radius || !this.wallLos(b.eye, center)) continue;
      const facing = Math.cos(angleDiff(yawTo(to), b.yaw)) > 0.2 ? 1 : 0.45;
      b.blindFor = Math.max(b.blindFor, 4.5 * facing * (1 - dist / radius) + 0.6);
    }
  }

  /** nuvem de fumaça: corta a visão dos bots (e dos tiros deles) até sumir */
  addSmoke(center: THREE.Vector3, radius: number, seconds: number) {
    this.smokes.push({ center: center.clone().setY(Math.max(center.y, 0) + radius * 0.45), radius, t: 0, life: seconds });
  }

  /** avança o tempo das nuvens (no mesmo relógio das partículas, que andam até pausado) */
  updateSmoke(dt: number) {
    for (let i = this.smokes.length - 1; i >= 0; i--) if ((this.smokes[i].t += dt) >= this.smokes[i].life) this.smokes.splice(i, 1);
  }

  /** quanto o ponto está dentro de alguma fumaça (0 fora .. 1 no meio) */
  smokeAt(p: THREE.Vector3) {
    let k = 0;
    for (const s of this.smokes) {
      const r = s.radius * this.smokeGrowth(s);
      if (r <= 0) continue;
      k = Math.max(k, 1 - p.distanceTo(s.center) / r);
    }
    return Math.max(0, k);
  }

  private smokeGrowth(s: { t: number; life: number }) {
    // cresce em ~1,5 s e encolhe no último segundo e meio
    return Math.min(1, s.t / 1.5, (s.life - s.t) / 1.5);
  }

  private smokeBlocks(a: THREE.Vector3, b: THREE.Vector3) {
    for (const s of this.smokes) {
      const r = s.radius * this.smokeGrowth(s) * 0.85;
      if (r <= 0.3) continue;
      this.seg.set(a, b).closestPointToPoint(s.center, true, this.segP);
      if (this.segP.distanceToSquared(s.center) < r * r) return true;
    }
    return false;
  }

  private hurtPlayer(n: number, from: THREE.Vector3, by: string) {
    if (!this.playerAlive) return;
    const killed = this.playerHealth.damage(n);
    this.d.ui.damaged(from, n);
    this.d.sfx.hurt();
    if (killed) {
      this.deaths++; this.respawnIn = PLAYER_RESPAWN; this.lastKiller = by;
      this.d.ui.playerDied(by);
    }
  }

  /** ponto de nascimento mais longe dos bots vivos */
  private safeSpawn() {
    let best = this.d.spawns[0], bestD = -1;
    for (const s of this.d.spawns) {
      const near = Math.min(...this.bots.filter((b) => b.alive).map((b) => b.body.feet.distanceTo(s)), Infinity);
      if (near > bestD) { bestD = near; best = s; }
    }
    return best;
  }

  update(dt: number, renderFeet: (b: Bot, out: THREE.Vector3) => THREE.Vector3) {
    const p = this.d.physics.player;
    if (!this.playerAlive) {
      this.respawnIn = Math.max(this.remote ? 0 : -Infinity, this.respawnIn - dt);
      if (this.respawnIn <= 0 && !this.remote) {
        const s = this.safeSpawn();
        p.feet.copy(s); p.prevFeet.copy(s); p.velocity.set(0, 0, 0);
        this.playerHealth.reset(); this.respawnIn = 0;
        this.d.ui.playerRespawned();
      }
    } else if (!this.remote) this.playerHealth.update(dt);

    this.views.root.visible = this.enabled;
    if (!this.enabled) return;
    const v = this.view;
    v.eye.copy(this.d.camera.position); v.feet.copy(p.feet);
    v.alive = this.playerAlive; v.speed = p.speed; v.crouched = p.height < PLAYER.stand - 0.2;
    for (const b of this.bots) {
      for (const shot of b.update(dt, v, this.bots)) this.botShot(b, shot.from, shot.dir, shot.hit, shot.damage);
    }
    this.views.update(this.bots, dt, renderFeet);
  }

  private botShot(b: Bot, from: THREE.Vector3, dir: THREE.Vector3, hit: boolean, damage: number) {
    const eye = this.d.camera.position;
    this.onEnemyShot?.(b.name, from);
    this.d.sfx.shot('rifle', from.distanceTo(eye), from);
    this.d.effects.muzzle(from, dir, false);
    this.d.effects.flash(from, 5, 0.05, 6, 0xffa850);
    // a visão do bot é checada poucas vezes por segundo: confere de novo na hora do tiro
    if (hit && this.world.los(from, eye)) { this.hurtPlayer(damage, from, b.name); return; }
    // errou: a bala segue e bate no cenário; se passar perto da cabeça, zune
    this.ray.set(from, dir);
    const near = this.ray.distanceToPoint(eye);
    const along = this.tmp.copy(eye).sub(from).dot(dir);
    if (near < 1.5 && along > 0) this.d.sfx.whiz(near, this.tmp.copy(from).addScaledVector(dir, along));
    const w = this.d.physics.raycast(from, dir, 120);
    if (w) {
      const surface = w.box ? this.d.surfaces.get(w.box) ?? 'concrete' : 'concrete';
      this.d.effects.impact(surface, w.point, w.normal);
      const dist = w.point.distanceTo(eye);
      if (dist < 25) this.d.sfx.impact(surface, dist, w.point);
    }
  }

  /** online: o servidor mandou a vida nova (from = de onde veio o dano) */
  setServerHealth(hp: number, from: THREE.Vector3 | null, by = '') {
    if (!this.playerAlive) return;
    const h = this.playerHealth, lost = h.hp - hp;
    h.hp = THREE.MathUtils.clamp(hp, 0, h.max);
    if (lost > 0.5 && from) { this.d.ui.damaged(from, lost); this.d.sfx.hurt(); }
    if (h.dead) {
      this.deaths++; this.respawnIn = PLAYER_RESPAWN; this.lastKiller = by;
      this.d.ui.playerDied(by);
    }
  }

  /** online: o servidor mandou renascer em at */
  serverRespawn(at: THREE.Vector3) {
    const p = this.d.physics.player;
    p.feet.copy(at); p.prevFeet.copy(at); p.velocity.set(0, 0, 0);
    this.playerHealth.reset(); this.respawnIn = 0;
    this.d.ui.playerRespawned();
  }

  get waypoints(): readonly THREE.Vector3[] { return this.world.waypoints; }

  /** para testes: quantos bots vivos */
  get botsAlive() { return this.bots.filter((b) => b.alive).length; }
  static readonly respawnSeconds = BOT.respawn;
}
