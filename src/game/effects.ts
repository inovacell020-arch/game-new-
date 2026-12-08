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
const MAX_SCORCH = 16;

/** mancha de queimado: centro preto, borda irregular que some */
function scorchTexture(size = 128) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = x - size / 2 + 0.5, dy = y - size / 2 + 0.5;
    const ang = Math.atan2(dy, dx);
    const edge = 0.78 + 0.12 * Math.sin(ang * 5) + 0.07 * Math.sin(ang * 13 + 1); // borda irregular
    const r = Math.hypot(dx, dy) / (size / 2) / edge;
    const a = Math.max(0, Math.min(1, (1 - r) * 2.2)) * (0.75 + 0.25 * Math.random());
    const i = (y * size + x) * 4; d[i] = 14; d[i + 1] = 12; d[i + 2] = 10; d[i + 3] = Math.round(a * 235);
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

const C = (hex: number) => new THREE.Color(hex);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  readonly root = new THREE.Group();
  readonly sparks = new Particles(400, true, 0.0);
  readonly dust = new Particles(500, false, 0.0);
  /** fumaça preta de explosão: fica no ar por vários segundos */
  readonly smoke = new Particles(220, false, 0.0);
  /** bola de fogo (aditiva, cresce rápido) */
  readonly fire = new Particles(120, true, 0.0);
  /** nuvem da granada de fumaça (piscina própria: dura 15 s e não pode roubar a da explosão) */
  readonly cloud = new Particles(160, false, 0.0);
  /** luz forte da explosão (uma só, reaproveitada) */
  /**
   * A ÚNICA luz pontual do mundo, dividida entre clarão do tiro e explosão.
   * Fica sempre na cena (só a intensidade muda): mudar o número de luzes
   * recompila os materiais e trava o jogo.
   */
  readonly fxLight = new THREE.PointLight(0xffa040, 0, 16, 1.6);
  private fxLife = 0;
  private fxMax = 1;
  private fxPeak = 0;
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
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  private static readonly X = new THREE.Vector3(1, 0, 0);
  private scorches: THREE.InstancedMesh;
  private scorchIdx = 0;
  private motesT = 0;

  constructor() {
    const brass = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.95, roughness: 0.22, emissive: 0x3a2a08 });
    // cápsulas grandes e brilhantes, caindo mais devagar (efeito de cinema)
    this.shells = new Chunks(new THREE.CylinderGeometry(0.008, 0.008, 0.042, 8).rotateZ(Math.PI / 2), brass, 50, 2.5, 11);
    const rough = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    this.debris = new Chunks(new THREE.BoxGeometry(0.06, 0.03, 0.04), rough, 160, 4);
    const glass = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.8 });
    this.shards = new Chunks(new THREE.PlaneGeometry(0.08, 0.06), glass, 120, 4);
    (this.shards.mesh.material as THREE.Material).side = THREE.DoubleSide;
    const dMat = new THREE.MeshStandardMaterial({ map: bulletHole(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.14, 0.14), dMat, MAX_DECALS);
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.receiveShadow = true;
    const sMat = new THREE.MeshStandardMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, roughness: 1 });
    this.scorches = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), sMat, MAX_SCORCH);
    this.scorches.count = 0; this.scorches.frustumCulled = false; this.scorches.receiveShadow = true;
    this.root.add(this.fxLight, this.cloud.points, this.smoke.points, this.fire.points, this.sparks.points, this.dust.points, this.shells.mesh, this.debris.mesh, this.shards.mesh, this.decals, this.scorches);
  }

  get decalCount() { return this.decals.count; }

  setViewport(h: number, fov: number) {
    for (const p of [this.sparks, this.dust, this.smoke, this.fire, this.cloud]) p.setViewportHeight(h, fov);
  }

  /** mancha de queimado no chão (piscina própria, textura própria) */
  private scorch(c: THREE.Vector3) {
    const s = rnd(2.4, 3.2);
    this.q.setFromAxisAngle(Effects.Y, Math.random() * Math.PI * 2).multiply(this.q2.setFromAxisAngle(Effects.X, -Math.PI / 2));
    this.scorches.setMatrixAt(this.scorchIdx, this.m.compose(this.v.set(c.x, 0.008 + this.scorchIdx * 0.0005, c.z), this.q, this.s.set(s, s, 1)));
    this.scorchIdx = (this.scorchIdx + 1) % MAX_SCORCH;
    this.scorches.count = Math.min(MAX_SCORCH, this.scorches.count + 1);
    this.scorches.instanceMatrix.needsUpdate = true;
  }

  decal(point: THREE.Vector3, normal: THREE.Vector3, size = 1) {
    this.q.setFromUnitVectors(Effects.Z, normal).multiply(this.q2.setFromAxisAngle(Effects.Z, Math.random() * Math.PI * 2));
    const s = rnd(0.7, 1.3) * size;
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

  /** acerto num inimigo: borrifo escuro curto (discreto) */
  blood(p: THREE.Vector3, dir: THREE.Vector3) {
    for (let i = 0; i < 6; i++) this.dust.spawn({ pos: p, vel: this.cone(dir, 0.5, 2.5), color: 0x4a0c0c, size: rnd(0.06, 0.12), life: rnd(0.25, 0.45), gravity: 4, drag: 3, grow: 0.3, alpha: 0.8 });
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

  /**
   * Explosão em 3 tempos: clarão + bola de fogo, pedaços escuros voando,
   * e coluna de fumaça preta que sobe devagar e fica no ar.
   */
  explosion(c: THREE.Vector3) {
    const at = (r: number, y = 0) => new THREE.Vector3(c.x + rnd(-r, r), c.y + y + rnd(-r, r) * 0.6, c.z + rnd(-r, r));
    for (let i = 0; i < 14; i++) this.fire.spawn({ pos: at(0.4), vel: new THREE.Vector3(rnd(-2.5, 2.5), rnd(1, 4.5), rnd(-2.5, 2.5)), color: i % 3 ? 0xff8a2a : 0xfff0c0, size: rnd(0.8, 1.6), life: rnd(0.3, 0.55), gravity: -1, drag: 3, grow: 5, alpha: 0.9 });
    for (let i = 0; i < 30; i++) this.sparks.spawn({ pos: at(0.3, 0.2), vel: new THREE.Vector3(rnd(-9, 9), rnd(3, 12), rnd(-9, 9)), color: 0xffb347, size: rnd(0.04, 0.07), life: rnd(0.5, 1.2), gravity: 12, drag: 0.8 });
    const dark = [C(0x1d1a17), C(0x2e2721), C(0x5a1f16)];
    for (let i = 0; i < 26; i++) this.debris.spawn(at(0.4, 0.3), new THREE.Vector3(rnd(-7, 7), rnd(4, 11), rnd(-7, 7)), rnd(1.5, 4), dark[i % 3]);
    for (let i = 0; i < 26; i++) {
      const t = i / 26;
      this.smoke.spawn({ pos: at(0.6, t * 1.5), vel: new THREE.Vector3(rnd(-0.4, 0.4), rnd(0.7, 1.6), rnd(-0.4, 0.4)), color: i % 4 ? 0x1b1a19 : 0x3a3631, size: rnd(1.2, 2.2), life: rnd(7, 13), gravity: -0.05, drag: 0.35, grow: rnd(0.5, 0.9), alpha: rnd(0.45, 0.7) });
    }
    // marca de queimado no chão
    this.scorch(c);
    this.flash(this.v.set(c.x, c.y + 1.2, c.z), 60, 0.45, 16, 0xffa040);
  }

  /** granada de fumaça: nuvem cinza que se abre em volta e fica no ar */
  smokeCloud(c: THREE.Vector3, radius: number, seconds: number) {
    const n = 48;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.3, 0.3), out = rnd(0.6, 1) * radius * 1.1;
      this.cloud.spawn({
        pos: new THREE.Vector3(c.x, c.y + 0.2, c.z),
        vel: new THREE.Vector3(Math.cos(a) * out, rnd(0.4, 1.2) + (i % 3) * 0.9, Math.sin(a) * out),
        color: i % 3 ? 0x9a9b97 : 0x7f817e, size: rnd(1.4, 2.2), life: seconds * rnd(0.85, 1.05),
        gravity: -0.03, drag: 1.4, grow: rnd(0.12, 0.22), alpha: rnd(0.75, 0.95),
      });
    }
    for (let i = 0; i < 10; i++) this.dust.spawn({ pos: c, vel: new THREE.Vector3(rnd(-1, 1), rnd(1, 3), rnd(-1, 1)), color: C(0xd6d4cc), size: rnd(0.2, 0.4), life: 1.2, gravity: -0.2, drag: 2, grow: 1, alpha: 0.6 });
  }

  /** granada de luz: clarão branco forte e faíscas */
  flashBurst(c: THREE.Vector3) {
    for (let i = 0; i < 24; i++) this.sparks.spawn({ pos: c, vel: new THREE.Vector3(rnd(-6, 6), rnd(1, 7), rnd(-6, 6)), color: C(0xfff6e0), size: rnd(0.03, 0.06), life: rnd(0.2, 0.5), gravity: 8 });
    for (let i = 0; i < 6; i++) this.dust.spawn({ pos: c, vel: new THREE.Vector3(rnd(-0.6, 0.6), rnd(0.3, 1), rnd(-0.6, 0.6)), color: C(0xbdbab2), size: rnd(0.3, 0.6), life: rnd(1.5, 2.5), gravity: -0.1, drag: 2, grow: 0.8, alpha: 0.4 });
    this.flash(this.v.set(c.x, c.y + 0.4, c.z), 90, 0.18, 22, 0xf4f6ff);
  }

  /** acende a luz de efeito (a mais forte ganha se duas coincidirem) */
  flash(pos: THREE.Vector3, intensity: number, life: number, distance: number, color: number) {
    const current = this.fxPeak * (this.fxLife / this.fxMax) ** 2;
    if (current > intensity) return;
    this.fxLight.position.copy(pos); this.fxLight.distance = distance; this.fxLight.color.setHex(color);
    this.fxPeak = intensity; this.fxLife = life; this.fxMax = life;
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
    // poucas e grandes o bastante para ver (cada ponto custa na tela toda)
    while (this.motesT > 0.2) {
      this.motesT -= 0.2;
      const pos = new THREE.Vector3(center.x + rnd(-8, 8), rnd(0.3, 4), center.z + rnd(-8, 8));
      this.dust.spawn({ pos, vel: new THREE.Vector3(rnd(-0.1, 0.1), rnd(-0.03, 0.05), rnd(-0.1, 0.1)), color: C(0xffe2b8), size: rnd(0.012, 0.022), life: rnd(4, 7), gravity: 0, drag: 0, alpha: 0.5 });
    }
  }

  update(dt: number) {
    this.fxLife = Math.max(0, this.fxLife - dt);
    this.fxLight.intensity = this.fxPeak * (this.fxLife / this.fxMax) ** 2;
    this.sparks.update(dt); this.dust.update(dt); this.smoke.update(dt); this.fire.update(dt); this.cloud.update(dt);
    this.shells.update(dt); this.debris.update(dt); this.shards.update(dt);
  }
}
