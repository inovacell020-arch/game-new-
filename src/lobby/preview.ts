// Personagem 3D no centro do lobby. Modelo feito de formas simples (original,
// provisório até termos personagens modelados). Leve de propósito:
// sem mapa de sombras (só uma sombra de contato), DPR limitado e o desenho
// para quando a aba está escondida ou um painel cobre a tela.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CatalogEntry } from '../core/catalog';
import type { Character } from './data';
import { gunShape } from './gunArt';
import { Choreographer, READY, type SupportTarget } from './pose';

const DOWN = new THREE.Vector3(0, -1, 0);
const UPPER_ARM = 0.3, FOREARM = 0.3;
const HIP_Y = 0.95;
/** ponto do bolso de pente no colete (espaço do corpo) */
const POUCH = new THREE.Vector3(0.13, 1.08, 0.22);
const CHEST = new THREE.Vector3(0.06, 1.3, 0.2);

/**
 * IK de dois ossos: cotovelo para o ombro S alcançar o alvo T.
 * `pole` diz para onde o cotovelo dobra. Escreve o cotovelo em `out`.
 */
export function solveElbow(S: THREE.Vector3, T: THREE.Vector3, a: number, b: number, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const dir = out.subVectors(T, S);
  const d = THREE.MathUtils.clamp(dir.length(), 1e-4, a + b - 1e-4);
  dir.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const bend = _tmp.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(dir, dir.y);
  bend.normalize();
  return out.multiplyScalar(a * cosA).addScaledVector(bend, a * sinA).add(S);
}
const _tmp = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

interface Arm { shoulder: THREE.Vector3; upper: THREE.Group; fore: THREE.Group; pole: THREE.Vector3; elbow: THREE.Vector3; target: THREE.Vector3 }

const MAX_DPR = 1.5;
const CAM_DIST = 6.4;
const REST_YAW = 0.45; // pose de descanso: virado para a direita, a arma aparece de perfil

/** Textura de gradiente radial (sombra de contato e brilho do piso). */
function radialTexture(inner: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Mats { suit: THREE.MeshStandardMaterial; vest: THREE.MeshStandardMaterial; skin: THREE.MeshStandardMaterial; accent: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial; gun: THREE.MeshStandardMaterial }

export class CharacterPreview {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  private readonly root = new THREE.Group(); // gira (arrastar)
  private readonly body = new THREE.Group(); // respira
  private readonly head = new THREE.Group();
  private readonly upper = new THREE.Group(); // tronco para cima (inclina e abaixa)
  private readonly anchors = { grip: new THREE.Object3D(), guard: new THREE.Object3D(), mag: new THREE.Object3D() };
  private arms: Arm[] = [];
  private readonly choreo = new Choreographer();
  // pose atual (segue a pose-alvo suavemente)
  private readonly cur = { gunPos: new THREE.Vector3(...READY.gunPos), gunRot: new THREE.Vector3(...READY.gunRot), headYaw: READY.headYaw, headPitch: READY.headPitch, lean: 0, crouch: 0, support: new THREE.Vector3() };
  private supportInit = false;
  private readonly mats: Mats;
  private readonly gunHolder = new THREE.Group();
  private gunGeos: THREE.BufferGeometry[] = [];
  private readonly ring: THREE.Mesh;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly resizeObs: ResizeObserver;
  private readonly timer = new THREE.Timer();
  private active = true;
  private yaw = REST_YAW;
  private yawVel = 0;
  private dragging = false;
  private lastX = 0;
  private idleFor = 0;
  private shift = 0; // deslocamento horizontal da imagem (fração da largura)
  private shiftTarget = 0;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);

    const m = (color: number, roughness = 0.85, metalness = 0) => this.track(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
    this.mats = { suit: m(0), vest: m(0), skin: m(0, 0.7), accent: m(0, 0.5), dark: m(0x141516, 0.9), gun: m(0x222426, 0.45, 0.6) };
    this.mats.accent.emissiveIntensity = 0.6;

    this.buildLights();
    this.ring = this.buildStage();
    this.buildCharacter();
    this.root.add(this.body);
    this.scene.add(this.root);

    this.camera.position.set(0, 1.3, CAM_DIST);
    this.camera.lookAt(0, 0.92, 0);

    this.bindDrag();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.resize();
    this.timer.connect(document); // aba escondida: o tempo não acumula
    this.renderer.setAnimationLoop(this.frame);
  }

  private track<T extends { dispose(): void }>(o: T): T { this.disposables.push(o); return o; }

  private geo(w: number, h: number, d: number, r = 0.03): RoundedBoxGeometry {
    return this.track(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)));
  }

  private part(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight(0x9fb3c8, 0x2a2018, 1.1));
    const key = new THREE.DirectionalLight(0xffd2a0, 2.6); // luz quente de anoitecer
    key.position.set(-2.5, 3.5, 3);
    const rim = new THREE.DirectionalLight(0x7fb4ff, 2.2); // contorno frio por trás
    rim.position.set(2.5, 2.2, -3);
    this.scene.add(key, rim);
  }

  private buildStage(): THREE.Mesh {
    const floorTex = this.track(radialTexture('rgba(242,178,51,0.22)', 'rgba(242,178,51,0)'));
    const floor = new THREE.Mesh(this.track(new THREE.CircleGeometry(1.6, 48)), this.track(new THREE.MeshBasicMaterial({ map: floorTex, transparent: true, depthWrite: false })));
    floor.rotation.x = -Math.PI / 2;
    const shadowTex = this.track(radialTexture('rgba(0,0,0,0.75)', 'rgba(0,0,0,0)'));
    const shadow = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.3, 1.3)), this.track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.002;
    const ring = new THREE.Mesh(this.track(new THREE.RingGeometry(0.95, 1.0, 64)), this.track(new THREE.MeshBasicMaterial({ color: 0xf2b233, transparent: true, opacity: 0.55, depthWrite: false })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    this.scene.add(floor, shadow, ring);
    return ring;
  }

  private buildCharacter(): void {
    const { suit, vest, skin, accent, dark } = this.mats;
    const b = this.body;
    // pernas
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(0.11 * s, 0.95, 0);
      leg.rotation.z = 0.04 * s;
      this.part(leg, this.geo(0.17, 0.46, 0.19), suit, 0, -0.23, 0);
      this.part(leg, this.geo(0.18, 0.1, 0.2), vest, 0, -0.38, 0.02); // joelheira
      this.part(leg, this.geo(0.15, 0.42, 0.17), suit, 0, -0.66, 0);
      this.part(leg, this.geo(0.17, 0.11, 0.28, 0.04), dark, 0, -0.9, 0.04);
      b.add(leg);
    }
    const u = this.upper;
    b.add(u);
    // tronco, colete e cinto
    this.part(u, this.geo(0.44, 0.54, 0.25, 0.06), suit, 0, 1.22, 0);
    this.part(u, this.geo(0.48, 0.4, 0.32, 0.05), vest, 0, 1.2, 0);
    this.part(u, this.geo(0.16, 0.05, 0.02, 0.008), accent, -0.12, 1.3, 0.165); // faixa de identificação no peito
    for (const x of [-0.13, 0, 0.13]) this.part(u, this.geo(0.1, 0.13, 0.06, 0.015), dark, x, 1.1, 0.18); // bolsos
    this.part(u, this.geo(0.46, 0.07, 0.28, 0.02), dark, 0, 0.97, 0);
    // cabeça
    this.head.position.set(0, 1.5, 0);
    this.part(this.head, this.track(new THREE.CylinderGeometry(0.06, 0.07, 0.08, 12)), skin, 0, 0.02, 0);
    const face = this.part(this.head, this.track(new THREE.SphereGeometry(0.115, 20, 16)), skin, 0, 0.14, 0.01);
    face.scale.set(0.95, 1.12, 1);
    const helmet = this.part(this.head, this.track(new THREE.SphereGeometry(0.13, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2)), vest, 0, 0.17, 0);
    helmet.scale.set(1, 0.85, 1.05);
    this.part(this.head, this.geo(0.27, 0.025, 0.27, 0.01), dark, 0, 0.17, 0);
    this.part(this.head, this.geo(0.19, 0.045, 0.04, 0.015), accent, 0, 0.15, 0.11); // óculos
    this.part(this.head, this.geo(0.2, 0.07, 0.05, 0.02), dark, 0, 0.06, 0.1); // máscara
    u.add(this.head);
    // braços: segmentos que a IK aponta a cada quadro (as mãos ficam presas na arma)
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Vector3(0.29 * side, 1.42, 0.02);
      this.part(u, this.geo(0.14, 0.13, 0.15, 0.045), vest, shoulder.x, shoulder.y - 0.02, shoulder.z); // ombreira
      const upperArm = new THREE.Group(), fore = new THREE.Group();
      this.part(upperArm, this.geo(0.11, UPPER_ARM, 0.12), suit, 0, -UPPER_ARM / 2, 0);
      this.part(fore, this.geo(0.1, FOREARM - 0.04, 0.11), suit, 0, -(FOREARM - 0.04) / 2, 0);
      this.part(fore, this.geo(0.085, 0.07, 0.1, 0.03), accent, 0, -FOREARM + 0.05, 0); // punho
      this.part(fore, this.geo(0.09, 0.1, 0.1, 0.035), dark, 0, -FOREARM, 0); // luva
      u.add(upperArm, fore);
      // mão do gatilho (lado -x) dobra para baixo e para fora; a de apoio, para baixo
      const pole = side < 0 ? new THREE.Vector3(-0.7, -1, -0.3) : new THREE.Vector3(0.5, -1, -0.2);
      this.arms.push({ shoulder, upper: upperArm, fore, pole, elbow: new THREE.Vector3(), target: new THREE.Vector3() });
    }
    // arma equipada (trocada por setWeapon)
    u.add(this.gunHolder);
  }

  setCharacter(c: Character): void {
    this.mats.suit.color.setHex(c.colors.suit);
    this.mats.vest.color.setHex(c.colors.vest);
    this.mats.skin.color.setHex(c.colors.skin);
    this.mats.accent.color.setHex(c.colors.accent);
    this.mats.accent.emissive.setHex(c.colors.accent);
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(c.colors.accent);
    this.yawVel += 4; // pequeno giro de "troca"
  }

  /** Monta a arma principal equipada a partir da mesma silhueta do Armazém. */
  setWeapon(e: CatalogEntry): void {
    for (const g of this.gunGeos) g.dispose();
    this.gunGeos = [];
    this.gunHolder.clear();
    const s = gunShape(e);
    const { gun, dark } = this.mats;
    const box = (w: number, h: number, d: number, mat: THREE.Material, y: number, z: number) => {
      const geo = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.012, w / 2, h / 2, d / 2));
      this.gunGeos.push(geo);
      this.part(this.gunHolder, geo, mat, 0, y, z);
    };
    // z cresce para a frente (cano). A empunhadura fica perto da origem (onde está a mão).
    const stockLen = s.stock === 'full' ? 0.22 : s.stock === 'short' ? 0.12 : 0;
    const z0 = -s.body * (s.bullpup ? 0.6 : 0.35);
    const h = s.height + 0.03;
    if (stockLen) box(0.05, s.stock === 'full' ? h : 0.03, stockLen, dark, s.stock === 'full' ? -0.01 : 0.02, z0 - stockLen / 2);
    box(0.07, h, s.body, gun, 0, z0 + s.body / 2);
    box(0.045, 0.13, 0.06, dark, -h / 2 - 0.05, z0 + s.body * (s.bullpup ? 0.6 : 0.3)); // empunhadura
    const magZ = z0 + s.body * (s.bullpup ? 0.18 : 0.55);
    if (s.mag === 'straight' || s.mag === 'curved') box(0.04, 0.16, 0.05, dark, -h / 2 - 0.07, magZ);
    if (s.mag === 'box') box(0.06, 0.08, e.cls === 'mg' ? 0.12 : 0.07, dark, -h / 2 - 0.04, magZ);
    if (s.mag === 'tube') box(0.035, 0.035, s.barrel * 0.8, dark, -h / 2 + 0.005, z0 + s.body + s.barrel * 0.4);
    if (s.scope) box(0.05, 0.05, Math.max(0.14, s.body * 0.45), dark, h / 2 + 0.04, z0 + s.body * 0.45);
    const zEnd = z0 + s.body;
    // pontos onde as mãos seguram (a IK leva as mãos até eles)
    const gripZ = z0 + s.body * (s.bullpup ? 0.6 : 0.3);
    this.anchors.grip.position.set(-0.03, -h / 2 - 0.06, gripZ);
    this.anchors.guard.position.set(0.03, -h / 2 - 0.03, Math.min(zEnd + s.barrel * 0.3, gripZ + 0.32));
    this.anchors.mag.position.set(0.03, -h / 2 - 0.1, magZ);
    this.gunHolder.add(this.anchors.grip, this.anchors.guard, this.anchors.mag);
    this.choreo.play('inspect'); // trocou de arma: confere a nova
    if (s.barrel > 0) {
      const cyl = new THREE.CylinderGeometry(0.015, 0.015, s.barrel, 8);
      this.gunGeos.push(cyl);
      this.part(this.gunHolder, cyl, gun, 0, 0.01, zEnd + s.barrel / 2).rotation.x = Math.PI / 2;
    }
    if (s.suppressor) {
      const cyl = new THREE.CylinderGeometry(0.028, 0.028, 0.1, 10);
      this.gunGeos.push(cyl);
      this.part(this.gunHolder, cyl, dark, 0, 0.01, zEnd + s.barrel + 0.05).rotation.x = Math.PI / 2;
    }
  }

  /** Empurra o personagem para o lado, em fração da largura (o lobby usa 0.13 com o Armazém aberto). Só anima com o 3D ativo. */
  setShift(f: number): void { this.shiftTarget = f; }

  private applyShift(): void {
    const { width: w, height: h } = this.renderer.domElement;
    if (Math.abs(this.shift) < 1e-3) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, -this.shift * w, 0, w, h);
  }

  /** Desliga o desenho quando um painel cobre o personagem (poupa GPU/bateria). */
  setActive(on: boolean): void {
    this.active = on;
  }

  private bindDrag(): void {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      this.dragging = true; this.lastX = e.clientX; el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      this.lastX = e.clientX;
      this.yaw += dx * 0.01;
      this.yawVel = dx * 0.25;
      this.idleFor = 0;
    });
    const up = () => { this.dragging = false; };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  private resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // tela estreita: afasta a câmera para o corpo inteiro caber
    this.camera.position.z = CAM_DIST * Math.max(1, 1.1 / this.camera.aspect);
    this.applyShift(); // também atualiza a projeção
    this.camera.updateProjectionMatrix();
    if (!this.active) this.renderer.render(this.scene, this.camera);
  }

  private frame = (time: number): void => {
    if (!this.active || document.hidden) return;
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.1);
    const t = this.timer.getElapsed();
    if (!this.dragging) {
      this.idleFor += dt;
      this.yaw += this.yawVel * dt;
      this.yawVel *= Math.exp(-3 * dt);
      // depois de um tempo parado volta devagar a olhar para a frente
      if (this.idleFor > 2.5) {
        // volta pelo caminho mais curto, sem "desenrolar" as voltas já dadas
        this.yaw = REST_YAW + Math.atan2(Math.sin(this.yaw - REST_YAW), Math.cos(this.yaw - REST_YAW));
        this.yaw += (REST_YAW - this.yaw) * (1 - Math.exp(-0.8 * dt));
      }
    }
    this.root.rotation.y = this.yaw;
    if (this.shift !== this.shiftTarget) {
      this.shift += (this.shiftTarget - this.shift) * (1 - Math.exp(-10 * dt));
      if (Math.abs(this.shift - this.shiftTarget) < 1e-3) this.shift = this.shiftTarget;
      this.applyShift();
    }
    this.animate(dt, t);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.15 * Math.sin(t * 2);
    this.renderer.render(this.scene, this.camera);
  };

  /** Segue a pose da coreografia e prende as mãos na arma (IK). */
  private animate(dt: number, t: number): void {
    const target = this.choreo.update(dt);
    const k = 1 - Math.exp(-7 * dt), c = this.cur;
    c.gunPos.lerp(_v.set(...target.gunPos), k);
    c.gunRot.lerp(_v.set(...target.gunRot), k);
    c.headYaw += (target.headYaw - c.headYaw) * k;
    c.headPitch += (target.headPitch - c.headPitch) * k;
    c.lean += (target.lean - c.lean) * k;
    c.crouch += (target.crouch - c.crouch) * k;
    // respiração e balanço do peso
    const breath = Math.sin(t * 1.6), sway = Math.sin(t * 0.55);
    const lean = c.lean + sway * 0.012;
    this.upper.rotation.z = lean;
    this.upper.position.set(Math.sin(lean) * HIP_Y, HIP_Y - Math.cos(lean) * HIP_Y - c.crouch + breath * 0.005, 0);
    this.gunHolder.position.copy(c.gunPos).y += breath * 0.004;
    this.gunHolder.rotation.set(c.gunRot.x + breath * 0.01, c.gunRot.y, c.gunRot.z);
    this.head.rotation.set(c.headPitch + Math.sin(t * 0.7) * 0.02, c.headYaw + Math.sin(t * 0.45) * 0.06, 0);
    // mãos
    this.upper.updateMatrixWorld(true);
    const [trigger, support] = this.arms;
    this.toUpper(this.anchors.grip, trigger.target);
    const want = this.supportPoint(target.support, _w);
    if (!this.supportInit) { this.cur.support.copy(want); this.supportInit = true; }
    this.cur.support.lerp(want, 1 - Math.exp(-9 * dt));
    support.target.copy(this.cur.support);
    for (const arm of this.arms) {
      solveElbow(arm.shoulder, arm.target, UPPER_ARM, FOREARM, arm.pole, arm.elbow);
      arm.upper.position.copy(arm.shoulder);
      arm.upper.quaternion.setFromUnitVectors(DOWN, _v.subVectors(arm.elbow, arm.shoulder).normalize());
      arm.fore.position.copy(arm.elbow);
      arm.fore.quaternion.setFromUnitVectors(DOWN, _v.subVectors(arm.target, arm.elbow).normalize());
    }
  }

  /** Posição de um ponto da arma no espaço do tronco. */
  private toUpper(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    return this.upper.worldToLocal(o.getWorldPosition(out));
  }

  private supportPoint(s: SupportTarget, out: THREE.Vector3): THREE.Vector3 {
    if (s === 'pouch') return out.copy(POUCH);
    if (s === 'chest') return out.copy(CHEST);
    return this.toUpper(s === 'mag' ? this.anchors.mag : this.anchors.guard, out);
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObs.disconnect();
    this.timer.disconnect();
    for (const d of this.disposables) d.dispose();
    for (const g of this.gunGeos) g.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
