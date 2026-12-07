import * as THREE from 'three';
import { Particles } from './particles';
import { Chunks } from './chunks';
import type { Surface } from '../world/surfaces';
import type { BreakEvent } from '../world/destructibles';
import { bulletHole } from '../world/textures';

// Todos os efeitos de mundo do tiro: faíscas, poeira, fumaça, lascas,
// cápsulas, cacos de vidro e marcas de bala. Tudo em "piscinas" de tamanho fixo:
// atirar muito não cria objetos novos nem derruba o FPS.

export const MAX_DECALS = 128;

const C = (hex: number) => new THREE.Color(hex);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  readonly root = new THREE.Group();
  readonly sparks = new Particles(400, true, 0.0);
  readonly dust = new Particles(500, false, 0.0);
  readonly shells: Chunks;
  readonly debris: Chunks;
  readonly shards: Chunks;
  private decals: THREE.InstancedMesh;
  private decalIdx = 0;
  private v = new THREE.Vector3();
  private t = new THREE.Vector3();
  private b = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private static readonly Z = new THREE.Vector3(0, 0, 1);
  private motesT = 0;

  constructor() {
    const brass = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.3 });
    this.shells = new Chunks(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 6).rotateZ(Math.PI / 2), brass, 60, 3);
    const rough = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    this.debris = new Chunks(new THREE.BoxGeometry(0.06, 0.03, 0.04), rough, 160, 4);
    const glass = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.8 });
    this.shards = new Chunks(new THREE.PlaneGeometry(0.08, 0.06), glass, 120, 4);
    (this.shards.mesh.material as THREE.Material).side = THREE.DoubleSide;
    const dMat = new THREE.MeshStandardMaterial({ map: bulletHole(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.14, 0.14), dMat, MAX_DECALS);
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.receiveShadow = true;
    this.root.add(this.sparks.points, this.dust.points, this.shells.mesh, this.debris.mesh, this.shards.mesh, this.decals);
  }

  get decalCount() { return this.decals.count; }

  setViewport(h: number, fov: number) { this.sparks.setViewportHeight(h, fov); this.dust.setViewportHeight(h, fov); }

  decal(point: THREE.Vector3, normal: THREE.Vector3) {
    this.q.setFromUnitVectors(Effects.Z, normal).multiply(this.q2.setFromAxisAngle(Effects.Z, Math.random() * Math.PI * 2));
    const s = rnd(0.7, 1.3);
    this.decals.setMatrixAt(this.decalIdx, this.m.compose(this.v.copy(point).addScaledVector(normal, 0.003), this.q, this.s.setScalar(s)));
    this.decalIdx = (this.decalIdx + 1) % MAX_DECALS;
    this.decals.count = Math.min(MAX_DECALS, this.decals.count + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  /** direção aleatória num cone em volta de n */
  private cone(n: THREE.Vector3, spread: number, speed: number) {
    this.t.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread).add(n).normalize();
    return this.t.multiplyScalar(speed * rnd(0.5, 1.2)).clone();
  }

  /** acerto de bala numa superfície */
  impact(surface: Surface, p: THREE.Vector3, n: THREE.Vector3) {
    const pos = this.b.copy(p).addScaledVector(n, 0.02).clone();
    const puff = (color: number, count: number, size: number, speed: number, life = 0.9) => {
      for (let i = 0; i < count; i++) this.dust.spawn({ pos, vel: this.cone(n, 0.6, speed), color: C(color), size: size * rnd(0.7, 1.3), life: life * rnd(0.7, 1.2), gravity: -0.15, drag: 3.5, grow: size * 1.8, alpha: 0.55 });
    };
    const sparks = (count: number, speed: number) => {
      for (let i = 0; i < count; i++) this.sparks.spawn({ pos, vel: this.cone(n, 0.9, speed), color: C(0xffb347), size: rnd(0.025, 0.045), life: rnd(0.12, 0.35), gravity: 9, drag: 1.5 });
    };
    const chips = (color: number, count: number, scale: number, speed: number) => {
      const c = C(color);
      for (let i = 0; i < count; i++) this.debris.spawn(pos, this.cone(n, 0.8, speed), scale * rnd(0.6, 1.2), c);
    };
    switch (surface) {
      case 'metal': sparks(10, 7); puff(0x8a8a86, 2, 0.12, 1.2, 0.5); break;
      case 'wood': chips(0x7a5232, 4, 0.7, 4); puff(0x9a7a58, 3, 0.15, 1.5); break;
      case 'sand': puff(0xb9a57e, 6, 0.2, 2.5, 1.2); break;
      case 'glass': sparks(3, 3); for (let i = 0; i < 4; i++) this.shards.spawn(pos, this.cone(n, 0.8, 3), 0.4, C(0xa8c6d8)); break;
      default: chips(0x8d8a83, 3, 0.5, 4); puff(0xa39f96, 4, 0.16, 1.6); sparks(2, 5);
    }
  }

  /** objeto destrutível quebrou */
  burst(e: BreakEvent) {
    const { center, size, dir } = e;
    const at = () => this.v.set(center.x + rnd(-0.5, 0.5) * size.x, center.y + rnd(-0.5, 0.5) * size.y, center.z + rnd(-0.5, 0.5) * size.z).clone();
    const push = (up: number, sp: number) => new THREE.Vector3(dir.x * sp + rnd(-2, 2), rnd(1, up), dir.z * sp + rnd(-2, 2));
    if (e.kind === 'crate') {
      const wood = [C(0x7a5232), C(0x5e3d24), C(0x8c6440)];
      for (let i = 0; i < 26; i++) this.debris.spawn(at(), push(6, 3), rnd(1.5, 4), wood[i % 3]);
      for (let i = 0; i < 14; i++) this.dust.spawn({ pos: at(), vel: push(1.5, 0.6), color: C(0x9c8366), size: rnd(0.4, 0.8), life: rnd(1.2, 2), gravity: -0.1, drag: 2.5, grow: 0.8, alpha: 0.45 });
    } else if (e.kind === 'glass') {
      for (let i = 0; i < 40; i++) this.shards.spawn(at(), push(1.5, 2), rnd(0.6, 1.6), C(0xa8c6d8));
      for (let i = 0; i < 8; i++) this.sparks.spawn({ pos: at(), vel: push(2, 1), color: C(0xdff2ff), size: 0.03, life: 0.3, gravity: 4 });
    } else {
      for (let i = 0; i < 16; i++) this.sparks.spawn({ pos: at(), vel: push(4, 2), color: C(0xffb347), size: 0.04, life: rnd(0.2, 0.4), gravity: 9 });
      for (let i = 0; i < 8; i++) this.dust.spawn({ pos: at(), vel: push(1, 0.5), color: C(0x8c8578), size: rnd(0.3, 0.6), life: 1.5, gravity: -0.1, drag: 2.5, grow: 0.6, alpha: 0.4 });
    }
  }

  /** fumaça na boca do cano e brasas */
  muzzle(pos: THREE.Vector3, fwd: THREE.Vector3, heavy: boolean) {
    const n = heavy ? 6 : 2;
    for (let i = 0; i < n; i++) this.dust.spawn({ pos, vel: this.cone(fwd, 0.3, heavy ? 2.2 : 1.2), color: C(0xb8b4ac), size: rnd(0.05, 0.1), life: rnd(0.5, 0.9), gravity: -0.4, drag: 4, grow: 0.35, alpha: 0.28 });
    if (heavy) for (let i = 0; i < 6; i++) this.sparks.spawn({ pos, vel: this.cone(fwd, 0.25, 9), color: C(0xffa040), size: 0.02, life: rnd(0.08, 0.2), gravity: 3 });
  }

  shell(pos: THREE.Vector3, vel: THREE.Vector3, color: number) { this.shells.spawn(pos, vel, 1, C(color)); }

  /** poeira suspensa no ar perto do jogador (só visual) */
  motes(center: THREE.Vector3, dt: number, on: boolean) {
    if (!on) return;
    this.motesT += dt;
    while (this.motesT > 0.08) {
      this.motesT -= 0.08;
      const pos = new THREE.Vector3(center.x + rnd(-8, 8), rnd(0.3, 4), center.z + rnd(-8, 8));
      this.dust.spawn({ pos, vel: new THREE.Vector3(rnd(-0.1, 0.1), rnd(-0.03, 0.05), rnd(-0.1, 0.1)), color: C(0xffe2b8), size: rnd(0.012, 0.022), life: rnd(4, 7), gravity: 0, drag: 0, alpha: 0.5 });
    }
  }

  update(dt: number) {
    this.sparks.update(dt); this.dust.update(dt);
    this.shells.update(dt); this.debris.update(dt); this.shards.update(dt);
  }
}
