import * as THREE from 'three';

// Partículas em "piscina" de tamanho fixo: um único desenho por sistema,
// nada é criado ou destruído durante o jogo (sem lixo para o coletor).
// Cada partícula tem cor, tamanho, vida, gravidade, arrasto e crescimento.

export interface Spawn {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color | number;
  size: number;
  life: number;
  gravity?: number;
  drag?: number;
  /** quanto o tamanho cresce por segundo (fumaça) */
  grow?: number;
  alpha?: number;
}

const vert = /* glsl */ `
attribute vec3 aColor; attribute float aAlpha; attribute float aSize;
varying vec3 vColor; varying float vAlpha;
uniform float uScale;
void main() {
  vColor = aColor; vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aAlpha > 0.0 ? aSize * uScale / max(0.1, -mv.z) : 0.0;
}`;
const frag = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
uniform float uSoft;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  float a = vAlpha * smoothstep(1.0, uSoft, d);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array;
  private alpha: Float32Array; private size: Float32Array;
  private life: Float32Array; private maxLife: Float32Array; private grav: Float32Array;
  private drag: Float32Array; private grow: Float32Array; private a0: Float32Array;
  private next = 0;
  private alive = 0;
  private material: THREE.ShaderMaterial;
  private _c = new THREE.Color();

  constructor(readonly capacity: number, additive: boolean, soft = 0.0) {
    const n = capacity;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.col = new Float32Array(n * 3);
    this.alpha = new Float32Array(n); this.size = new Float32Array(n); this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n);
    this.grow = new Float32Array(n); this.a0 = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 400 }, uSoft: { value: soft } },
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  /** tamanho na tela depende da altura da janela */
  setViewportHeight(h: number, fov: number) {
    this.material.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
  }

  get count() { return this.alive; }

  spawn(s: Spawn) {
    const i = this.next; this.next = (this.next + 1) % this.capacity;
    if (this.life[i] <= 0) this.alive++;
    this.pos.set([s.pos.x, s.pos.y, s.pos.z], i * 3);
    this.vel.set([s.vel.x, s.vel.y, s.vel.z], i * 3);
    const c = typeof s.color === 'number' ? this._c.setHex(s.color) : s.color;
    this.col.set([c.r, c.g, c.b], i * 3);
    this.size[i] = s.size; this.life[i] = this.maxLife[i] = s.life;
    this.grav[i] = s.gravity ?? 0; this.drag[i] = s.drag ?? 0; this.grow[i] = s.grow ?? 0;
    this.a0[i] = this.alpha[i] = s.alpha ?? 1;
  }

  update(dt: number) {
    if (this.alive === 0) return;
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      alive++;
      const k = i * 3, d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.01 && this.grav[i] > 0) { this.pos[k + 1] = 0.01; this.vel[k + 1] *= -0.3; this.vel[k] *= 0.6; this.vel[k + 2] *= 0.6; }
      this.size[i] += this.grow[i] * dt;
      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = this.a0[i] * Math.min(1, t * 2.5);
    }
    this.alive = alive;
    const g = this.points.geometry;
    for (const name of ['position', 'aColor', 'aAlpha', 'aSize']) g.getAttribute(name).needsUpdate = true;
  }
}
