import * as THREE from 'three';

// Pedaços físicos simples (cápsulas de bala, lascas de madeira, cacos):
// InstancedMesh de tamanho fixo, gravidade, quique no chão e giro.
// Depois de um tempo afundam e somem. Um desenho por tipo.

export class Chunks {
  readonly mesh: THREE.InstancedMesh;
  private p: THREE.Vector3[] = []; private v: THREE.Vector3[] = [];
  private r: THREE.Euler[] = []; private w: THREE.Vector3[] = [];
  private s: number[] = []; private life: number[] = [];
  private bounced: boolean[] = [];
  private next = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private sc = new THREE.Vector3();
  /** chamado no primeiro quique (ex.: tilintar da cápsula) */
  onBounce: (pos: THREE.Vector3) => void = () => {};

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly capacity: number, private lifetime = 6, private gravity = 18) {
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false; this.mesh.receiveShadow = true;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) {
      this.p.push(new THREE.Vector3()); this.v.push(new THREE.Vector3()); this.r.push(new THREE.Euler());
      this.w.push(new THREE.Vector3()); this.s.push(1); this.life.push(0); this.bounced.push(true);
      this.mesh.setMatrixAt(i, zero);
    }
  }

  spawn(pos: THREE.Vector3, vel: THREE.Vector3, scale = 1, color?: THREE.Color) {
    const i = this.next; this.next = (this.next + 1) % this.capacity;
    this.p[i].copy(pos); this.v[i].copy(vel);
    this.r[i].set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    this.w[i].set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30);
    this.s[i] = scale; this.life[i] = this.lifetime; this.bounced[i] = false;
    if (color) this.mesh.setColorAt(i, color);
  }

  get active() { return this.life.filter((l) => l > 0).length; }

  update(dt: number) {
    let dirty = false;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      dirty = true;
      this.life[i] -= dt;
      const p = this.p[i], v = this.v[i];
      v.y -= this.gravity * dt;
      p.addScaledVector(v, dt);
      if (p.y < 0.02) {
        p.y = 0.02;
        if (!this.bounced[i]) { this.bounced[i] = true; this.onBounce(p); }
        v.y = Math.abs(v.y) > 0.8 ? -v.y * 0.35 : 0;
        v.x *= 0.55; v.z *= 0.55; this.w[i].multiplyScalar(0.6);
      }
      this.r[i].x += this.w[i].x * dt; this.r[i].y += this.w[i].y * dt; this.r[i].z += this.w[i].z * dt;
      // último segundo: encolhe e some
      const k = this.life[i] <= 0 ? 0 : Math.min(1, this.life[i]) * this.s[i];
      this.mesh.setMatrixAt(i, this.m.compose(p, this.q.setFromEuler(this.r[i]), this.sc.setScalar(k)));
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
