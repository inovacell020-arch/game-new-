import * as THREE from 'three';
import type { GrenadeDef } from './weapons';

// Granadas lançadas: voo com gravidade, quicando nas caixas do cenário e no
// chão, rolando até parar. Sem gráficos (testável); quem chama desenha e
// reage aos eventos (quique, estouro).

export const GRENADE_RADIUS = 0.045;
const GRAVITY = 16;
const STEP = 1 / 120;
const BOUNCE = 0.42;
const FRICTION = 0.72;

export interface LiveGrenade {
  readonly id: number;
  readonly def: GrenadeDef;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  /** giro visual (radianos) */
  spin: THREE.Euler;
  age: number;
  resting: boolean;
}

export interface GrenadeEvents {
  /** bateu em algo com força (velocidade do choque em m/s) */
  bounce?(g: LiveGrenade, speed: number): void;
  /** estourou: a granada sai da lista logo depois */
  detonate(g: LiveGrenade): void;
}

export class GrenadeSim {
  readonly live: LiveGrenade[] = [];
  private nextId = 1;
  private acc = 0;
  private boxes: THREE.Box3[] = [];

  constructor(private colliders: readonly THREE.Box3[], private bounds?: THREE.Box3) {}

  throw(def: GrenadeDef, pos: THREE.Vector3, vel: THREE.Vector3): LiveGrenade {
    const g: LiveGrenade = { id: this.nextId++, def, pos: pos.clone(), vel: vel.clone(), spin: new THREE.Euler(), age: 0, resting: false };
    // nasceu dentro de uma parede (encostado nela): volta para fora
    this.collide(g, true);
    this.live.push(g);
    return g;
  }

  clear() { this.live.length = 0; this.acc = 0; }

  update(dt: number, ev: GrenadeEvents) {
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      for (let i = this.live.length - 1; i >= 0; i--) {
        const g = this.live[i];
        g.age += STEP;
        if (!g.resting) this.step(g, ev);
        const pop = g.age >= g.def.fuse || (g.def.kind === 'smoke' && g.resting && g.age > 0.8);
        if (pop) { this.live.splice(i, 1); ev.detonate(g); }
      }
    }
  }

  private step(g: LiveGrenade, ev: GrenadeEvents) {
    g.vel.y -= GRAVITY * STEP;
    g.pos.addScaledVector(g.vel, STEP);
    const speed = g.vel.length();
    g.spin.x += speed * STEP * 9; g.spin.z += speed * STEP * 4;
    const impact = this.collide(g, false);
    if (impact > 1.2) ev.bounce?.(g, impact);
    // parado no chão (ou em cima de uma caixa): deixa de simular
    if (g.vel.lengthSq() < 0.04 && this.supported(g)) { g.vel.set(0, 0, 0); g.resting = true; }
  }

  private supported(g: LiveGrenade) {
    if (g.pos.y <= GRENADE_RADIUS + 0.01) return true;
    const p = g.pos;
    for (const b of this.colliders) {
      if (p.x >= b.min.x && p.x <= b.max.x && p.z >= b.min.z && p.z <= b.max.z && Math.abs(p.y - GRENADE_RADIUS - b.max.y) < 0.02) return true;
    }
    return false;
  }

  /** empurra para fora das caixas e rebate; retorna a maior velocidade de choque */
  private collide(g: LiveGrenade, spawn: boolean) {
    const r = GRENADE_RADIUS, p = g.pos, v = g.vel;
    let impact = 0;
    const hitAxis = (axis: 'x' | 'y' | 'z', sign: number) => {
      const vn = v[axis] * sign; // < 0: indo contra a superfície
      if (vn < 0) {
        impact = Math.max(impact, -vn);
        v[axis] = -v[axis] * BOUNCE;
        for (const o of ['x', 'y', 'z'] as const) if (o !== axis) v[o] *= FRICTION;
      }
    };
    if (p.y < r) { p.y = r; hitAxis('y', 1); }
    if (this.bounds) {
      for (const a of ['x', 'z'] as const) {
        if (p[a] < this.bounds.min[a] + r) { p[a] = this.bounds.min[a] + r; hitAxis(a, 1); }
        if (p[a] > this.bounds.max[a] - r) { p[a] = this.bounds.max[a] - r; hitAxis(a, -1); }
      }
    }
    this.boxes.length = 0;
    for (const b of this.colliders) {
      if (p.x > b.min.x - r && p.x < b.max.x + r && p.y > b.min.y - r && p.y < b.max.y + r && p.z > b.min.z - r && p.z < b.max.z + r) this.boxes.push(b);
    }
    for (const b of this.boxes) {
      // menor penetração decide a face (com o sentido da velocidade desempatando no nascimento)
      const pen = [
        { a: 'x' as const, s: -1, d: p.x - (b.min.x - r) }, { a: 'x' as const, s: 1, d: b.max.x + r - p.x },
        { a: 'y' as const, s: -1, d: p.y - (b.min.y - r) }, { a: 'y' as const, s: 1, d: b.max.y + r - p.y },
        { a: 'z' as const, s: -1, d: p.z - (b.min.z - r) }, { a: 'z' as const, s: 1, d: b.max.z + r - p.z },
      ];
      let best = pen[0];
      for (const c of pen) if (c.d < best.d) best = c;
      if (best.d <= 0) continue;
      p[best.a] += best.s * best.d;
      if (!spawn) hitAxis(best.a, best.s);
    }
    return impact;
  }
}
