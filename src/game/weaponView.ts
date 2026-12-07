import * as THREE from 'three';
import { WeaponState } from '../core/weaponState';
import type { PhysicsWorld } from '../core/physics';
import { bulletHole, flashTexture } from '../world/textures';

// Parte visual e sonora da arma: modelo procedural original, balanço,
// recuo, clarão, som sintetizado e marcas de tiro.
// Marcas de tiro usam UMA InstancedMesh de tamanho fixo (uma chamada de
// desenho, nunca cresce): o FPS não cai quanto mais você atira.

export const MAX_DECALS = 128;
const SPREAD = 0.012;

export class WeaponView {
  readonly state = new WeaponState({ magSize: 30, reserve: 120, fireInterval: 0.095, reloadTime: 1.6 });
  readonly model = new THREE.Group();
  private flash: THREE.Sprite;
  private flashLight: THREE.PointLight;
  private flashLife = 0;
  private recoil = 0;
  private decals: THREE.InstancedMesh;
  private decalIdx = 0;
  private audio?: AudioContext;
  private noise?: AudioBuffer;
  /** chamado a cada tiro (ex.: recuo da câmera) */
  onShot: () => void = () => {};
  shotsFired = 0;

  /**
   * @param noDecal colisores onde não se desenha marca (a caixa só aproxima a forma
   *   real, então a marca ficaria flutuando no ar)
   */
  constructor(private camera: THREE.PerspectiveCamera, scene: THREE.Scene, private physics: PhysicsWorld, private noDecal: ReadonlySet<THREE.Box3> = new Set()) {
    // Fuzil original (formas próprias), metal com reflexo do céu
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.85, roughness: 0.32 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.6, roughness: 0.5 });
    const poly = new THREE.MeshStandardMaterial({ color: 0x3b3a33, roughness: 0.75 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x2f8f5b, roughness: 0.55, metalness: 0.2 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => {
      const me = new THREE.Mesh(g, m); me.position.set(x, y, z); me.rotation.x = rx; this.model.add(me);
    };
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const tube = (r: number, len: number, seg = 14) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2);
    add(box(0.062, 0.075, 0.36), steel, 0, 0, 0);                 // receptor superior
    add(box(0.058, 0.05, 0.26), dark, 0, -0.055, 0.03);           // receptor inferior
    add(box(0.024, 0.012, 0.42), dark, 0, 0.044, -0.04);          // trilho
    add(box(0.072, 0.07, 0.24), accent, 0, -0.002, -0.3);         // guarda-mão
    for (let i = 0; i < 4; i++) add(box(0.074, 0.012, 0.03), dark, 0, 0.0, -0.22 - i * 0.05); // ranhuras
    add(tube(0.012, 0.2), steel, 0, 0.012, -0.5);                 // cano
    add(tube(0.019, 0.06, 8), dark, 0, 0.012, -0.62);             // quebra-chamas
    add(box(0.04, 0.05, 0.03), dark, 0, 0.068, 0.1);              // mira traseira
    add(box(0.012, 0.05, 0.012), dark, 0, 0.062, -0.4);           // mira dianteira
    add(box(0.046, 0.12, 0.07), dark, 0, -0.12, -0.04, 0.18);     // carregador
    add(box(0.046, 0.08, 0.068), dark, 0, -0.2, -0.065, 0.42);    // curva do carregador
    add(box(0.04, 0.11, 0.05), poly, 0, -0.11, 0.12, -0.32);      // empunhadura
    add(box(0.035, 0.035, 0.14), dark, 0, -0.01, 0.22);           // tubo da coronha
    add(box(0.05, 0.085, 0.13), poly, 0, -0.025, 0.33);           // coronha
    add(box(0.02, 0.02, 0.04), steel, 0.035, 0.015, 0.05);        // alavanca de manejo
    this.model.scale.setScalar(0.68);
    camera.add(this.model);

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.scale.setScalar(0.16); this.flash.position.set(0, 0.012, -0.7); this.flash.visible = false;
    this.model.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffb060, 0, 6, 2);
    this.flashLight.position.set(0, 0.02, -0.75); this.model.add(this.flashLight);

    const dMat = new THREE.MeshStandardMaterial({ map: bulletHole(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.14, 0.14), dMat, MAX_DECALS);
    this.decals.count = 0;
    this.decals.frustumCulled = false;
    this.decals.receiveShadow = true;
    scene.add(this.decals);
  }

  get decalCount() { return this.decals.count; }

  setTrigger(on: boolean) { this.state.trigger = on; }
  reload() { this.state.reload(); }

  private sound() {
    try {
      const a = (this.audio ??= new AudioContext());
      if (!this.noise) {
        const len = Math.floor(0.18 * a.sampleRate);
        this.noise = a.createBuffer(1, len, a.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
      const src = a.createBufferSource(); src.buffer = this.noise;
      const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800 + Math.random() * 800;
      const g = a.createGain(); g.gain.value = 0.3;
      src.connect(f).connect(g).connect(a.destination); src.start();
    } catch { /* som é opcional */ }
  }

  private fire() {
    this.recoil = 1; this.flashLife = 0.05; this.shotsFired++;
    this.flash.material.rotation = Math.random() * Math.PI;
    this.sound();
    this.onShot();
    const dir = new THREE.Vector3((Math.random() - 0.5) * SPREAD, (Math.random() - 0.5) * SPREAD, -1)
      .applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()));
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const hit = this.physics.raycast(origin, dir, 200);
    if (hit && !(hit.box && this.noDecal.has(hit.box))) this.addDecal(hit.point, hit.normal);
  }

  private addDecal(point: THREE.Vector3, normal: THREE.Vector3) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.random() * Math.PI * 2));
    const s = 0.7 + Math.random() * 0.6;
    const m = new THREE.Matrix4().compose(point.clone().addScaledVector(normal, 0.003), q, new THREE.Vector3(s, s, s));
    this.decals.setMatrixAt(this.decalIdx, m);
    this.decalIdx = (this.decalIdx + 1) % MAX_DECALS;
    this.decals.count = Math.min(MAX_DECALS, this.decals.count + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, moveSpeed: number, look: { dx: number; dy: number }) {
    const shots = this.state.update(dt);
    for (let i = 0; i < shots; i++) this.fire();
    this.recoil = Math.max(0, this.recoil - dt * 9);
    this.flashLife -= dt;
    const fl = this.flashLife > 0;
    this.flash.visible = fl; this.flashLight.intensity = fl ? 4 : 0;

    const t = performance.now() / 1000;
    const r = this.state.reloading ? Math.sin(this.state.reloadProgress * Math.PI) : 0;
    const sway = Math.min(1, moveSpeed / 7);
    this.model.position.set(
      0.2 + Math.sin(t * 9) * 0.008 * sway - THREE.MathUtils.clamp(look.dx * 0.00005, -0.02, 0.02),
      -0.2 + Math.abs(Math.cos(t * 9)) * 0.008 * sway - r * 0.12 + THREE.MathUtils.clamp(look.dy * 0.00004, -0.02, 0.02),
      -0.4 + this.recoil * 0.04,
    );
    this.model.rotation.set(this.recoil * 0.06 - r * 0.5, 0, r * 0.4);
  }
}
