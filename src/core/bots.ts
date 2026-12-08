import * as THREE from 'three';
import { PlayerBody, FIXED_STEP } from './physics';
import { PLAYER } from './player';
import { Health } from './health';

// Inteligência dos bots de treino (sem gráficos, testável). Comportamento
// original, pensado para um tiroteio "de cinema":
// - CAÇAM o jogador: sabem mais ou menos onde ele está e vão até lá,
//   escutam tiros e vão conferir.
// - Ao ver o jogador: tempo de reação, encaram, mantêm distância, andam de
//   lado e atiram em rajadas (chance de acerto cai com distância e movimento).
// - COBERTURA: ferido, sem munição ou sob fogo, corre para trás de algo que
//   esconda o corpo agachado, recarrega/recupera e sai para atirar (espiar).
// - FLANCO: com dois bots, um segura o jogador na frente e o outro dá a volta
//   por um lado escondido.
// - SUPRESSÃO: quando o jogador some atrás de algo, atiram onde ele estava
//   por alguns segundos para mantê-lo abaixado.
// - Caminho: se não dá para ir reto, passa por um ponto do mapa que enxerga
//   os dois lados (planejador de um passo, barato).
// Morto, reaparece 30 s depois longe do jogador.

export const BOT = {
  hp: 100,
  respawn: 30,
  sight: 50,
  /** metade do campo de visão (rad) */
  halfFov: THREE.MathUtils.degToRad(70),
  reaction: 0.45,
  /** giro máximo (rad/s): mais baixo = vira com mais calma */
  turnRate: 3.4,
  /** quanto tempo o comando de andar leva para mudar (s): sem trocas bruscas de direção */
  inputLag: 0.28,
  burstMin: 3,
  burstMax: 6,
  burstGap: 0.12,
  pauseMin: 0.5,
  pauseMax: 1.1,
  damage: 9,
  mag: 30,
  reloadTime: 2.4,
  idealMin: 7,
  idealMax: 16,
  /** distância de onde escutam um tiro */
  hearing: 55,
  /** de quanto em quanto tempo atualizam o palpite de onde o jogador está */
  huntEvery: 7,
  suppressFor: 2.5,
} as const;

/** partes do corpo (caixas de acerto no espaço do bot: x direita, y cima, z frente = -z) */
export type HitZone = 'head' | 'torso' | 'arm' | 'leg';

/** caixas locais: pés na origem, olhando para -Z */
const ZONES: { zone: HitZone; box: THREE.Box3 }[] = [
  { zone: 'head', box: new THREE.Box3(new THREE.Vector3(-0.14, 1.48, -0.16), new THREE.Vector3(0.14, 1.8, 0.14)) },
  { zone: 'torso', box: new THREE.Box3(new THREE.Vector3(-0.24, 0.86, -0.15), new THREE.Vector3(0.24, 1.48, 0.15)) },
  { zone: 'arm', box: new THREE.Box3(new THREE.Vector3(-0.38, 1.0, -0.5), new THREE.Vector3(-0.24, 1.46, 0.1)) },
  { zone: 'arm', box: new THREE.Box3(new THREE.Vector3(0.24, 1.0, -0.5), new THREE.Vector3(0.38, 1.46, 0.1)) },
  { zone: 'leg', box: new THREE.Box3(new THREE.Vector3(-0.23, 0, -0.14), new THREE.Vector3(-0.02, 0.86, 0.14)) },
  { zone: 'leg', box: new THREE.Box3(new THREE.Vector3(0.02, 0, -0.14), new THREE.Vector3(0.23, 0.86, 0.14)) },
];

export interface BotWorld {
  /** true se nada fixo bloqueia a linha entre os pontos */
  los(from: THREE.Vector3, to: THREE.Vector3): boolean;
  /** pontos de chão livres (grade) para andar e reaparecer */
  waypoints: THREE.Vector3[];
  /** pontos de chão livres colados em algo (possíveis coberturas) */
  coverPoints: THREE.Vector3[];
  colliders: readonly THREE.Box3[];
  rng?: () => number;
}

export interface PlayerView {
  eye: THREE.Vector3;
  feet: THREE.Vector3;
  alive: boolean;
  speed: number;
  crouched: boolean;
}

export interface BotShot {
  from: THREE.Vector3;
  dir: THREE.Vector3;
  hit: boolean;
  damage: number;
}

export type BotState = 'hunt' | 'combat' | 'cover' | 'flank' | 'search' | 'dead';
export type BotRole = 'assault' | 'flank';

const UP = new THREE.Vector3(0, 1, 0);
const STAND_EYE = 1.62, CROUCH_EYE = 1.0;

/** yaw (0 olha para -Z) que aponta na direção d */
export function yawTo(d: THREE.Vector3) { return Math.atan2(-d.x, -d.z); }
export function angleDiff(a: number, b: number) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
const at = (p: THREE.Vector3, h: number) => new THREE.Vector3(p.x, p.y + h, p.z);

/**
 * Raio contra as partes do corpo de um soldado (bot ou jogador do online).
 * Pura: o servidor usa a mesma conta para conferir os tiros.
 */
export function hitTestBody(ray: THREE.Ray, maxDist: number, feet: THREE.Vector3, yaw: number, height: number): { distance: number; zone: HitZone; point: THREE.Vector3 } | null {
  // leva o raio para o espaço do corpo (pés na origem, sem giro, altura normalizada)
  const sy = height / PLAYER.stand;
  const q = new THREE.Quaternion().setFromAxisAngle(UP, -yaw);
  const o = ray.origin.clone().sub(feet).applyQuaternion(q); o.y /= sy;
  const d = ray.direction.clone().applyQuaternion(q); d.y /= sy;
  const local = new THREE.Ray(o, d.clone().normalize());
  let best: { t: number; zone: HitZone } | null = null;
  const p = new THREE.Vector3();
  for (const z of ZONES) {
    if (!local.intersectBox(z.box, p)) continue;
    // parâmetro t no raio original (a escala em y muda o comprimento)
    const t = p.clone().sub(o).length() / d.length();
    if (!best || t < best.t) best = { t, zone: z.zone };
  }
  if (!best || best.t > maxDist) return null;
  return { distance: best.t, zone: best.zone, point: ray.at(best.t, new THREE.Vector3()) };
}

export class Bot {
  readonly body: PlayerBody;
  readonly health = new Health(BOT.hp, 6, 10);
  yaw = 0;
  /** inclinação da mira (rad), para a pose */
  pitch = 0;
  state: BotState = 'hunt';
  respawnIn = 0;
  /** tempo desde a morte (animação de queda) */
  deadFor = 0;
  /** parte do corpo do último acerto que matou (pose da queda) */
  lastZone: HitZone = 'torso';
  firedThisFrame = false;
  ammo: number = BOT.mag;
  reloading = 0;
  crouching = false;
  private rng: () => number;
  private goal: THREE.Vector3 | null = null;
  private via: THREE.Vector3 | null = null;
  private viaT = 0;
  private seen = 0;
  private visible = false;
  private sinceSeen = Infinity;
  private sightCheck = 0;
  private lastKnown = new THREE.Vector3();
  private huntT = 0;
  private searchT = 0;
  private burst = 0;
  private fireT = 0.5;
  /** segundos cego por granada de luz (não vê nem atira) */
  blindFor = 0;
  private strafe = 1;
  /** comando de andar suavizado (frente/lado) */
  private smoothF = 0;
  private smoothR = 0;
  private strafeT = 0;
  private stuckT = 0;
  private stuckFrom = new THREE.Vector3();
  private acc = 0;
  private wantMove = false;
  private sinceHit = Infinity;
  private coverT = 0;
  private coverSearch = 0;
  private peekT = 0;
  private flankRef = new THREE.Vector3(Infinity, 0, 0);

  constructor(readonly name: string, private world: BotWorld, spawn: THREE.Vector3, readonly role: BotRole = 'assault') {
    this.body = new PlayerBody(world.colliders, spawn);
    this.rng = world.rng ?? Math.random;
    this.stuckFrom.copy(spawn);
  }

  get alive() { return !this.health.dead; }
  get eye() { return at(this.body.feet, this.crouching ? CROUCH_EYE : STAND_EYE); }

  /** Raio contra as partes do corpo (girando com o bot e encolhendo quando agachado). */
  hitTest(ray: THREE.Ray, maxDist: number): { distance: number; zone: HitZone; point: THREE.Vector3 } | null {
    if (!this.alive) return null;
    return hitTestBody(ray, maxDist, this.body.feet, this.yaw, this.body.height);
  }

  /** Leva dano; quem atirou vira o alvo. Retorna true se morreu. */
  damage(n: number, from?: THREE.Vector3, zone: HitZone = 'torso'): boolean {
    if (!this.alive) return false;
    const killed = this.health.damage(n);
    this.sinceHit = 0;
    if (killed) {
      this.state = 'dead'; this.respawnIn = BOT.respawn; this.deadFor = 0; this.lastZone = zone;
      this.body.velocity.set(0, 0, 0); this.crouching = false;
      return true;
    }
    if (from) {
      this.lastKnown.copy(from);
      if (this.state === 'hunt') { this.state = 'search'; this.searchT = 6; }
      this.seen = Math.max(this.seen, BOT.reaction * 0.7); // levar tiro acelera a reação
    }
    return false;
  }

  /** Escutou um tiro em pos: vai conferir. */
  hear(pos: THREE.Vector3) {
    if (!this.alive || this.state === 'combat' || this.state === 'cover') return;
    if (pos.distanceTo(this.body.feet) > BOT.hearing) return;
    this.lastKnown.copy(pos).setY(0);
    if (this.state !== 'flank') { this.state = 'search'; this.searchT = 8; }
  }

  respawn(player: THREE.Vector3) {
    const pts = [...this.world.waypoints].sort((a, b) => b.distanceToSquared(player) - a.distanceToSquared(player));
    const top = pts.slice(0, Math.max(1, Math.ceil(pts.length / 4)));
    const p = top[Math.floor(this.rng() * top.length)] ?? player.clone().add(new THREE.Vector3(10, 0, 0)); // mapa sem pontos livres
    this.body.feet.copy(p); this.body.prevFeet.copy(p); this.body.velocity.set(0, 0, 0);
    this.health.reset();
    this.state = 'hunt'; this.seen = 0; this.visible = false; this.goal = null; this.via = null;
    this.burst = 0; this.fireT = 0.6; this.blindFor = 0; this.ammo = BOT.mag; this.reloading = 0; this.crouching = false;
    this.huntT = 0; this.sinceSeen = Infinity; this.sinceHit = Infinity;
    this.stuckFrom.copy(p); this.stuckT = 0; this.smoothF = 0; this.smoothR = 0;
  }

  // ---------- Decisões

  /** melhor cobertura perto: esconde o corpo agachado e, se der, deixa espiar em pé */
  findCover(threat: THREE.Vector3, maxDist = 13): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null, bestScore = Infinity;
    const me = this.body.feet;
    for (const c of this.world.coverPoints) {
      const d = c.distanceTo(me);
      if (d > maxDist) continue;
      const toThreat = c.distanceTo(threat);
      if (toThreat < 4) continue;
      if (this.world.los(at(c, CROUCH_EYE), threat)) continue; // não esconde
      const peek = this.world.los(at(c, STAND_EYE), threat);
      const score = d + (peek ? 0 : 6) + Math.max(0, 6 - toThreat) * 2;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    return best;
  }

  /** ponto ao lado do jogador, escondido do caminho direto, de onde dá para atirar */
  findFlank(player: THREE.Vector3, ally: THREE.Vector3 | null): THREE.Vector3 | null {
    const front = (ally ?? this.body.feet).clone().sub(player).setY(0).normalize();
    const side = new THREE.Vector3(-front.z, 0, front.x);
    let best: THREE.Vector3 | null = null, bestScore = Infinity;
    for (const w of this.world.waypoints) {
      const rel = w.clone().sub(player).setY(0);
      const dist = rel.length();
      if (dist < 6 || dist > 18) continue;
      const lateral = Math.abs(rel.dot(side)) / dist; // 1 = bem do lado
      if (lateral < 0.75) continue;
      if (!this.world.los(at(w, STAND_EYE), at(player, STAND_EYE))) continue;
      const score = w.distanceTo(this.body.feet) - lateral * 8;
      if (score < bestScore) { bestScore = score; best = w; }
    }
    return best;
  }

  /** Caminho de um passo: se não dá para ir reto, passa por um ponto que enxerga os dois lados. */
  private steer(goal: THREE.Vector3, dt: number): THREE.Vector3 {
    const from = at(this.body.feet, 1.0);
    this.viaT -= dt;
    if (this.viaT <= 0) {
      this.viaT = 1.2;
      this.via = null;
      if (!this.world.los(from, at(goal, 1.0))) {
        let best: THREE.Vector3 | null = null, bestScore = Infinity;
        for (const w of this.world.waypoints) {
          const d = w.distanceTo(this.body.feet);
          if (d < 1.5 || d > 30) continue;
          if (!this.world.los(from, at(w, 1.0))) continue;
          const score = d + w.distanceTo(goal) * 1.3 + (this.world.los(at(w, 1.0), at(goal, 1.0)) ? 0 : 10);
          if (score < bestScore) { bestScore = score; best = w; }
        }
        this.via = best;
      }
    }
    const target = this.via && this.via.distanceTo(this.body.feet) > 1 ? this.via : goal;
    return target.clone().sub(this.body.feet).setY(0);
  }

  /** Avança a IA e a física. Retorna os tiros disparados neste quadro. */
  update(dt: number, player: PlayerView, allies: readonly Bot[] = []): BotShot[] {
    const shots: BotShot[] = [];
    this.firedThisFrame = false;
    if (!this.alive) {
      this.deadFor += dt;
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) this.respawn(player.feet);
      return shots;
    }
    this.health.update(dt);
    this.sinceHit += dt;
    if (this.reloading > 0) { this.reloading -= dt; if (this.reloading <= 0) this.ammo = BOT.mag; }

    // --- Visão
    const eye = this.eye;
    const toPlayer = player.eye.clone().sub(eye);
    const dist = toPlayer.length();
    this.sightCheck -= dt;
    if (this.blindFor > 0) { this.blindFor -= dt; this.visible = false; this.sightCheck = 0; }
    else if (this.sightCheck <= 0) {
      this.sightCheck = 0.15;
      const ang = Math.abs(angleDiff(yawTo(toPlayer), this.yaw));
      const aware = this.state === 'combat' || this.state === 'cover' || this.sinceHit < 2;
      this.visible = player.alive && dist < BOT.sight && (ang < BOT.halfFov || aware) && this.world.los(eye, player.eye);
    }
    if (this.visible) {
      this.seen += dt; this.sinceSeen = 0;
      this.lastKnown.copy(player.feet);
    } else {
      this.seen = Math.max(0, this.seen - dt * 0.5);
      this.sinceSeen += dt;
    }
    const engaged = this.seen >= BOT.reaction;

    // --- Escolha de estado
    if (!player.alive) {
      if (this.state !== 'hunt') { this.state = 'hunt'; this.goal = null; }
    } else if (this.state === 'cover') {
      // fica no esconderijo; sai quando recuperou e recarregou
      this.coverT -= dt;
      if (this.coverT <= 0 && this.reloading <= 0 && (this.health.hp > 70 || this.coverT < -6)) { this.state = engaged ? 'combat' : 'search'; this.searchT = 6; }
    } else if (engaged) {
      const hurt = this.sinceHit < 1.5 && this.health.hp < 60;
      const empty = this.ammo === 0 || this.reloading > 0;
      this.coverSearch -= dt;
      if ((hurt || empty) && this.state !== 'flank' && this.coverSearch <= 0) {
        this.coverSearch = 1; // procurar cobertura custa: no máximo 1x por segundo
        const c = this.findCover(player.eye);
        if (c) { this.state = 'cover'; this.goal = c; this.coverT = 2 + this.rng() * 1.5; this.peekT = 0; }
        else this.state = 'combat';
      } else if (this.role === 'flank' && this.state !== 'flank' && allies.some((a) => a !== this && a.alive && a.state === 'combat')
        && this.flankRef.distanceTo(player.feet) > 7) {
        const ally = allies.find((a) => a !== this && a.alive)?.body.feet ?? null;
        const f = this.findFlank(player.feet, ally);
        this.flankRef.copy(player.feet);
        if (f && f.distanceTo(this.body.feet) > 4) { this.state = 'flank'; this.goal = f; }
        else this.state = 'combat';
      } else if (this.state !== 'flank') this.state = 'combat';
    } else if (this.state === 'combat') {
      this.state = 'search'; this.searchT = 6;
    }
    if (this.state === 'flank' && this.goal && this.goal.distanceTo(this.body.feet) < 1.3) this.state = engaged ? 'combat' : 'search';
    if (this.state === 'search') {
      this.searchT -= dt;
      if (this.searchT <= 0 || this.lastKnown.distanceTo(this.body.feet) < 1.5) { this.state = 'hunt'; this.huntT = 0; }
    }
    if (this.state === 'hunt') {
      // palpite de onde o jogador está (com erro), atualizado de tempos em tempos
      this.huntT -= dt;
      if (this.huntT <= 0 || !this.goal) {
        this.huntT = BOT.huntEvery;
        const a = this.rng() * Math.PI * 2, r = 3 + this.rng() * 6;
        this.goal = player.feet.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
    }

    // --- Movimento
    let forward = 0, right = 0, sprint = false;
    let wantYaw = this.yaw;
    let move: THREE.Vector3 | null = null;
    this.crouching = false;
    if (this.state === 'combat') {
      wantYaw = yawTo(toPlayer);
      if (dist > BOT.idealMax) move = this.steer(player.feet, dt);
      else if (dist < BOT.idealMin) move = this.body.feet.clone().sub(player.feet).setY(0);
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafe = this.rng() < 0.5 ? -1 : 1; this.strafeT = 1.6 + this.rng() * 1.8; }
      right = this.strafe * 0.65; // passo lateral de quem mira, não corrida
    } else if (this.state === 'cover' && this.goal) {
      const d = this.goal.clone().sub(this.body.feet).setY(0);
      if (d.length() > 0.8) { move = this.steer(this.goal, dt); sprint = true; wantYaw = yawTo(move); }
      else {
        wantYaw = yawTo(toPlayer);
        // espia: levanta um pouco para atirar e volta a se abaixar
        this.peekT -= dt;
        if (this.peekT < -2.2) this.peekT = 1.6 + this.rng();
        this.crouching = this.peekT > 0 || this.reloading > 0 || this.coverT > 0;
      }
    } else if ((this.state === 'flank' || this.state === 'hunt') && this.goal) {
      move = this.steer(this.goal, dt);
      sprint = this.state === 'flank';
      wantYaw = this.visible && engaged ? yawTo(toPlayer) : yawTo(move);
    } else if (this.state === 'search') {
      const d = this.lastKnown.clone().sub(this.body.feet).setY(0);
      if (d.length() > 1.5) { move = this.steer(this.lastKnown, dt); wantYaw = this.sinceSeen < BOT.suppressFor ? yawTo(this.lastKnown.clone().sub(this.body.feet)) : yawTo(move); }
    }
    if (move && move.lengthSq() > 1e-6) {
      // direção do mundo -> frente/lado em relação a para onde o bot olha
      move.normalize();
      const local = move.clone().applyAxisAngle(UP, -this.yaw);
      forward += -local.z; right += local.x;
      if (this.state === 'combat') { forward *= 0.8; }
    }
    const diff = angleDiff(wantYaw, this.yaw);
    // vira acelerando e freando (ease), com limite de velocidade
    const turn = diff * Math.min(1, dt * 7);
    this.yaw += THREE.MathUtils.clamp(turn, -BOT.turnRate * dt, BOT.turnRate * dt);
    this.pitch = this.visible ? Math.atan2(toPlayer.y, Math.hypot(toPlayer.x, toPlayer.z)) : 0;
    if (this.state !== 'combat' && this.state !== 'cover' && Math.abs(diff) > 0.8) { forward *= 0.3; right *= 0.3; }
    let len = Math.hypot(forward, right);
    if (len > 1) { forward /= len; right /= len; }
    // o comando muda aos poucos: troca de lado e arrancadas ficam naturais
    const k = 1 - Math.exp(-dt / BOT.inputLag);
    this.smoothF += (forward - this.smoothF) * k; this.smoothR += (right - this.smoothR) * k;
    forward = this.smoothF; right = this.smoothR;
    len = Math.hypot(forward, right);
    this.wantMove = len > 0.05;
    this.body.setInput({ forward, right, jump: false, crouch: this.crouching, sprint: sprint && forward > 0.5, yaw: this.yaw });
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= FIXED_STEP) { this.body.step(FIXED_STEP); this.acc -= FIXED_STEP; }

    // --- Preso numa quina: troca de lado / de rota
    this.stuckT += dt;
    if (this.stuckT >= 1) {
      if (this.wantMove && this.stuckFrom.distanceTo(this.body.feet) < 0.3) {
        this.strafe = -this.strafe; this.viaT = 0;
        if (this.state === 'hunt') this.huntT = 0;
        if (this.state === 'flank') this.state = 'combat';
      }
      this.stuckT = 0; this.stuckFrom.copy(this.body.feet);
    }

    // --- Tiro
    this.fireT -= dt;
    const aimYaw = Math.abs(angleDiff(yawTo(toPlayer), this.yaw)) < 0.15;
    const canFight = this.state === 'combat' || (this.state === 'cover' && !this.crouching) || (this.state === 'flank' && engaged);
    const suppress = !this.visible && this.sinceSeen < BOT.suppressFor && (this.state === 'search' || this.state === 'combat')
      && this.world.los(this.eye, at(this.lastKnown, 1.2));
    if (this.reloading <= 0 && this.fireT <= 0 && player.alive && this.blindFor <= 0 && ((canFight && this.visible && engaged && aimYaw) || suppress)) {
      if (this.burst <= 0) {
        this.burst = BOT.burstMin + Math.floor(this.rng() * (BOT.burstMax - BOT.burstMin + 1));
        this.fireT = BOT.pauseMin + this.rng() * (BOT.pauseMax - BOT.pauseMin);
      } else {
        this.burst--; this.fireT = BOT.burstGap; this.ammo--;
        shots.push(this.visible ? this.shoot(player, dist) : this.suppressShot());
        this.firedThisFrame = true;
        if (this.ammo <= 0) { this.reloading = BOT.reloadTime; this.burst = 0; }
      }
    }
    return shots;
  }

  /** chance de acerto: cai com a distância, com o alvo correndo e agachado */
  static hitChance(dist: number, speed: number, crouched: boolean) {
    return THREE.MathUtils.clamp(0.6 - dist * 0.013 - speed * 0.035 - (crouched ? 0.08 : 0), 0.08, 0.62);
  }

  private shoot(player: PlayerView, dist: number): BotShot {
    const from = this.muzzle();
    // atirando andando ou espiando erra um pouco mais
    const moving = this.body.speed > 1 ? 0.85 : 1;
    const hit = this.rng() < Bot.hitChance(dist, player.speed, player.crouched) * moving;
    const dir = player.eye.clone().add(new THREE.Vector3(0, -0.45, 0)).sub(from).normalize();
    if (!hit) this.miss(dir);
    return { from, dir, hit, damage: hit ? BOT.damage : 0 };
  }

  /** tiro de supressão: onde o jogador foi visto por último (não acerta, só pressiona) */
  private suppressShot(): BotShot {
    const from = this.muzzle();
    const dir = at(this.lastKnown, 1.1).sub(from).normalize();
    this.miss(dir, 2);
    return { from, dir, hit: false, damage: 0 };
  }

  private miss(dir: THREE.Vector3, k = 1) {
    // passa perto: acerta o cenário atrás/ao lado
    const side = new THREE.Vector3().crossVectors(dir, UP).normalize();
    const off = (0.025 + this.rng() * 0.04) * k * (this.rng() < 0.5 ? -1 : 1);
    dir.addScaledVector(side, off).addScaledVector(UP, (this.rng() - 0.4) * 0.05 * k).normalize();
  }

  /** ponta da arma (aproximada) no mundo */
  muzzle() {
    const f = this.body.feet, h = this.crouching ? 0.95 : 1.35;
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const rightV = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    return new THREE.Vector3(f.x, f.y + h, f.z).addScaledVector(fwd, 0.75).addScaledVector(rightV, 0.12);
  }
}

/** Pontos de chão livres numa grade (patrulha, caminho e reaparecimento). */
export function openPoints(colliders: readonly THREE.Box3[], bounds: THREE.Box3, step = 3, margin = 0.6) {
  const pts: THREE.Vector3[] = [];
  const probe = new THREE.Box3();
  for (let x = bounds.min.x + step / 2; x < bounds.max.x; x += step) for (let z = bounds.min.z + step / 2; z < bounds.max.z; z += step) {
    probe.min.set(x - margin, 0.05, z - margin); probe.max.set(x + margin, PLAYER.stand, z + margin);
    if (!colliders.some((c) => c.intersectsBox(probe))) pts.push(new THREE.Vector3(x, 0, z));
  }
  return pts;
}

/** Pontos livres colados em algo com pelo menos 1 m de altura (bons para se esconder agachado). */
export function coverPointsFrom(colliders: readonly THREE.Box3[], bounds: THREE.Box3, step = 1) {
  const pts: THREE.Vector3[] = [];
  const probe = new THREE.Box3(), near = new THREE.Box3();
  for (let x = bounds.min.x + step / 2; x < bounds.max.x; x += step) for (let z = bounds.min.z + step / 2; z < bounds.max.z; z += step) {
    probe.min.set(x - 0.4, 0.05, z - 0.4); probe.max.set(x + 0.4, PLAYER.stand, z + 0.4);
    if (colliders.some((c) => c.intersectsBox(probe))) continue;
    near.min.set(x - 1.1, 0.05, z - 1.1); near.max.set(x + 1.1, 1.0, z + 1.1);
    if (colliders.some((c) => c.max.y >= 1.0 && c.intersectsBox(near))) pts.push(new THREE.Vector3(x, 0, z));
  }
  return pts;
}
