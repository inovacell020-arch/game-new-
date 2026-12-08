import * as THREE from 'three';
import { Bot, BOT, coverPointsFrom, openPoints, type BotWorld, type HitZone, type PlayerView } from '../core/bots';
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
  /** segundos até o jogador voltar (0 = vivo) */
  respawnIn = 0;
  lastKiller = '';
  private world: BotWorld;
  private view: PlayerView = { eye: new THREE.Vector3(), feet: new THREE.Vector3(), alive: true, speed: 0, crouched: false };
  private ray = new THREE.Ray();
  private tmp = new THREE.Vector3();

  constructor(private d: CombatDeps) {
    const los = (a: THREE.Vector3, b: THREE.Vector3) => {
      const dir = b.clone().sub(a), len = dir.length();
      if (len < 1e-3) return true;
      const hit = d.physics.raycast(a, dir.divideScalar(len), len);
      return !hit || hit.distance >= len - 0.05;
    };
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

  /** barril explodiu: fere bots e jogador conforme a distância (parede protege) */
  explosion(center: THREE.Vector3) {
    if (!this.enabled) return;
    const r = EXPLOSION_RADIUS + 0.5;
    const from = center.clone().setY(Math.max(center.y, 0.6));
    for (const b of this.bots) {
      if (!b.alive) continue;
      const chest = this.tmp.copy(b.body.feet).setY(b.body.feet.y + 1.1);
      const dist = chest.distanceTo(from);
      if (dist > r || !this.world.los(from, chest)) continue;
      if (b.damage(170 * (1 - dist / r), center, 'torso')) { this.kills++; this.d.ui.killed(b, 'torso'); }
    }
    if (this.playerAlive) {
      const eye = this.d.camera.position;
      const dist = eye.distanceTo(from);
      if (dist <= r && this.world.los(from, eye)) this.hurtPlayer(120 * (1 - dist / r), center, 'explosão');
    }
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
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) {
        const s = this.safeSpawn();
        p.feet.copy(s); p.prevFeet.copy(s); p.velocity.set(0, 0, 0);
        this.playerHealth.reset(); this.respawnIn = 0;
        this.d.ui.playerRespawned();
      }
    } else this.playerHealth.update(dt);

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
    this.d.sfx.shot('rifle', from.distanceTo(eye));
    this.d.effects.muzzle(from, dir, false);
    this.d.effects.flash(from, 5, 0.05, 6, 0xffa850);
    // a visão do bot é checada poucas vezes por segundo: confere de novo na hora do tiro
    if (hit && this.world.los(from, eye)) { this.hurtPlayer(damage, from, b.name); return; }
    // errou: a bala segue e bate no cenário; se passar perto da cabeça, zune
    this.ray.set(from, dir);
    const near = this.ray.distanceToPoint(eye);
    const along = this.tmp.copy(eye).sub(from).dot(dir);
    if (near < 1.5 && along > 0) this.d.sfx.whiz(near);
    const w = this.d.physics.raycast(from, dir, 120);
    if (w) {
      const surface = w.box ? this.d.surfaces.get(w.box) ?? 'concrete' : 'concrete';
      this.d.effects.impact(surface, w.point, w.normal);
      const dist = w.point.distanceTo(eye);
      if (dist < 25) this.d.sfx.impact(surface, dist);
    }
  }

  get waypoints(): readonly THREE.Vector3[] { return this.world.waypoints; }

  /** para testes: quantos bots vivos */
  get botsAlive() { return this.bots.filter((b) => b.alive).length; }
  static readonly respawnSeconds = BOT.respawn;
}
