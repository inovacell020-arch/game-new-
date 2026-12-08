// Personagem 3D no centro do lobby. Modelo feito de formas simples (original,
// provisório até termos personagens modelados). Leve de propósito:
// sem mapa de sombras (só uma sombra de contato), DPR limitado e o desenho
// para quando a aba está escondida ou um painel cobre a tela.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CatalogEntry } from '../core/catalog';
import type { Character } from './data';
import { buildGun, type GunModel } from '../game/gunModels';
import { Choreographer, READY, Spring, type SupportTarget } from './pose';

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const UPPER_ARM = 0.3, FOREARM = 0.3;
const THIGH = 0.44, SHIN = 0.42;
/** tornozelos plantados no chão (base de combate: pé do gatilho atrás) */
const FEET = [new THREE.Vector3(-0.15, 0.1, -0.1), new THREE.Vector3(0.14, 0.1, 0.1)];
const KNEE_POLE = [new THREE.Vector3(-0.25, 0, 1), new THREE.Vector3(0.2, 0, 1)];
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

interface Leg { side: number; thigh: THREE.Group; shin: THREE.Group; boot: THREE.Group; hip: THREE.Vector3; knee: THREE.Vector3; foot: THREE.Vector3; pole: THREE.Vector3 }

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
  private readonly hip = new THREE.Group(); // quadril: abaixa, passa o peso, gira e inclina o tronco
  private readonly upper = new THREE.Group(); // tronco para cima (coordenadas do corpo, filho do quadril)
  private readonly anchors = { grip: new THREE.Object3D(), guard: new THREE.Object3D(), mag: new THREE.Object3D(), charge: new THREE.Object3D() };
  private arms: Arm[] = [];
  private legs: Leg[] = [];
  private readonly choreo = new Choreographer();
  // pose atual: cada valor persegue a pose-alvo com uma mola (peso e assentamento)
  private readonly sp = {
    gun: READY.gunPos.map((v) => new Spring(v, 2.6, 0.62)).concat(READY.gunRot.map((v) => new Spring(v, 2.4, 0.6))),
    headYaw: new Spring(READY.headYaw, 2.2, 0.8), headPitch: new Spring(READY.headPitch, 2.2, 0.8),
    lean: new Spring(0, 1.8, 0.7), twist: new Spring(READY.twist, 1.6, 0.72), pitch: new Spring(READY.pitch, 1.8, 0.7),
    crouch: new Spring(READY.crouch, 2.4, 0.5), hipShift: new Spring(0, 1.4, 0.65),
    support: [new Spring(0, 4.2, 0.8), new Spring(0, 4.2, 0.8), new Spring(0, 4.2, 0.8)],
  };
  private supportInit = false;
  // camada de "vida" quando parado: troca o peso de pé, olha em volta
  private idle = { shift: 0, shiftIn: 2, look: [0, 0] as [number, number], lookIn: 1 };
  private readonly mats: Mats;
  private readonly gunHolder = new THREE.Group();
  private gunModel: GunModel | null = null;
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
    // pernas: coxa, canela e bota; a IK dobra os joelhos com os pés plantados
    for (const [i, side] of [-1, 1].entries()) {
      const thigh = new THREE.Group(), shin = new THREE.Group(), boot = new THREE.Group();
      this.part(thigh, this.geo(0.18, THIGH, 0.2), suit, 0, -THIGH / 2, 0);
      this.part(shin, this.geo(0.18, 0.1, 0.2), vest, 0, -0.02, 0.03); // joelheira
      this.part(shin, this.geo(0.15, SHIN - 0.04, 0.17), suit, 0, -SHIN / 2, 0);
      this.part(boot, this.geo(0.17, 0.11, 0.28, 0.04), dark, 0, -0.045, 0.04);
      boot.rotation.y = 0.18 * side; // ponta do pé para fora
      b.add(thigh, shin, boot);
      this.legs.push({ side, thigh, shin, boot, hip: new THREE.Vector3(), knee: new THREE.Vector3(), foot: FEET[i], pole: KNEE_POLE[i] });
    }
    const u = this.upper;
    this.hip.position.y = HIP_Y;
    u.position.y = -HIP_Y;
    this.hip.add(u);
    this.hip.rotation.order = 'YXZ';
    b.add(this.hip);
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

  /** Monta a arma principal equipada com o mesmo modelo 3D do jogo (texturas e peças iguais). */
  setWeapon(e: CatalogEntry): void {
    this.gunModel?.dispose();
    this.gunHolder.clear();
    const m = (this.gunModel = buildGun(e.id));
    m.group.scale.setScalar(1); // no jogo a arma é encolhida para caber na tela; aqui fica no tamanho real
    // o modelo aponta para -z; aqui o cano aponta para +z
    const wrap = new THREE.Group();
    wrap.rotation.y = Math.PI;
    wrap.add(m.group);
    wrap.updateMatrixWorld(true);
    // a empunhadura do modelo vai para onde a mão do gatilho fica (perto da origem)
    const grip = m.anchors.grip.getWorldPosition(new THREE.Vector3());
    wrap.position.set(0, -0.1, 0).sub(grip);
    wrap.updateMatrixWorld(true);
    // pontos onde as mãos seguram (a IK leva as mãos até eles), no espaço do suporte da arma
    const place = (dst: THREE.Object3D, src: THREE.Object3D, dx: number) => dst.position.copy(src.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(dx, 0, 0));
    place(this.anchors.grip, m.anchors.grip, -0.03);
    place(this.anchors.guard, m.anchors.guard, 0.03);
    place(this.anchors.mag, m.anchors.mag, 0.03);
    // alavanca de manejo: em cima, logo à frente da empunhadura
    this.anchors.charge.position.copy(this.anchors.grip.position).add(new THREE.Vector3(0.05, 0.12, 0.06));
    this.gunHolder.add(wrap, this.anchors.grip, this.anchors.guard, this.anchors.mag, this.anchors.charge);
    this.choreo.play('inspect'); // trocou de arma: confere a nova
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

  /** Segue a pose da coreografia (com molas), põe vida no corpo parado e prende mãos e pés (IK). */
  private animate(dt: number, t: number): void {
    const target = this.choreo.update(dt);
    const busy = this.choreo.current !== null;
    const id = this.idle, sp = this.sp;
    // parado: de tempos em tempos passa o peso para o outro pé e corre os olhos
    if ((id.shiftIn -= dt) <= 0) { id.shift = (Math.random() * 2 - 1) * 0.035; id.shiftIn = 2.5 + Math.random() * 3.5; }
    if ((id.lookIn -= dt) <= 0) { id.look = [(Math.random() * 2 - 1) * 0.22, (Math.random() * 2 - 1) * 0.07]; id.lookIn = 1 + Math.random() * 2.2; }
    const calm = busy ? 0.3 : 1;
    const g = [...target.gunPos, ...target.gunRot];
    const gun = sp.gun.map((s, i) => s.update(g[i], dt));
    const shift = sp.hipShift.update(target.hipShift + id.shift * calm, dt);
    const crouch = sp.crouch.update(target.crouch, dt);
    const twist = sp.twist.update(target.twist, dt);
    const pitch = sp.pitch.update(target.pitch, dt);
    // o tronco inclina contra o quadril para manter o equilíbrio
    const lean = sp.lean.update(target.lean - shift * 0.9, dt);
    const headYaw = sp.headYaw.update(target.headYaw + id.look[0] * calm, dt);
    const headPitch = sp.headPitch.update(target.headPitch + id.look[1] * calm, dt);
    // respiração (~17 por minuto) e um tremor leve de segurar o peso da arma
    const breath = Math.sin(t * 1.8);
    const hold = Math.sin(t * 1.3) * 0.010 + Math.sin(t * 2.9 + 1.7) * 0.005;
    this.hip.position.set(shift, HIP_Y - crouch + breath * 0.004, Math.max(0, crouch) * 0.25);
    this.hip.rotation.set(pitch - breath * 0.012 + crouch * 0.6, twist, lean);
    this.gunHolder.position.set(gun[0], gun[1] + breath * 0.005, gun[2]);
    this.gunHolder.rotation.set(gun[3] + breath * 0.012 + hold, gun[4] + hold * 0.8, gun[5]);
    // cabeça estabiliza: desfaz parte do giro e da inclinação do tronco
    this.head.rotation.set(headPitch - (pitch + crouch * 0.6) * 0.6, headYaw - twist * 0.35, -lean * 0.7);
    this.root.updateMatrixWorld(true);
    // mãos
    const [trigger, support] = this.arms;
    this.toUpper(this.anchors.grip, trigger.target);
    const want = this.supportPoint(target.support, _w);
    if (!this.supportInit) { sp.support.forEach((s, i) => { s.x = want.getComponent(i); }); this.supportInit = true; }
    support.target.set(sp.support[0].update(want.x, dt), sp.support[1].update(want.y, dt), sp.support[2].update(want.z, dt));
    for (const arm of this.arms) {
      solveElbow(arm.shoulder, arm.target, UPPER_ARM, FOREARM, arm.pole, arm.elbow);
      arm.upper.position.copy(arm.shoulder);
      arm.upper.quaternion.setFromUnitVectors(DOWN, _v.subVectors(arm.elbow, arm.shoulder).normalize());
      arm.fore.position.copy(arm.elbow);
      arm.fore.quaternion.setFromUnitVectors(DOWN, _v.subVectors(arm.target, arm.elbow).normalize());
    }
    // pernas: articulação do quadril acompanha a pélvis; pés ficam no chão
    for (const leg of this.legs) {
      leg.hip.set(0.11 * leg.side, HIP_Y - 0.02, 0).applyAxisAngle(UP, twist * 0.3);
      leg.hip.x += shift; leg.hip.y -= crouch; leg.hip.z += Math.max(0, crouch) * 0.25;
      solveElbow(leg.hip, leg.foot, THIGH, SHIN, leg.pole, leg.knee);
      leg.thigh.position.copy(leg.hip);
      leg.thigh.quaternion.setFromUnitVectors(DOWN, _v.subVectors(leg.knee, leg.hip).normalize());
      leg.shin.position.copy(leg.knee);
      leg.shin.quaternion.setFromUnitVectors(DOWN, _v.subVectors(leg.foot, leg.knee).normalize());
      leg.boot.position.copy(leg.foot);
    }
  }

  /** Posição de um ponto da arma no espaço do tronco. */
  private toUpper(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    return this.upper.worldToLocal(o.getWorldPosition(out));
  }

  private supportPoint(s: SupportTarget, out: THREE.Vector3): THREE.Vector3 {
    if (s === 'pouch') return out.copy(POUCH);
    if (s === 'chest') return out.copy(CHEST);
    if (s === 'charge') return this.toUpper(this.anchors.charge, out);
    return this.toUpper(s === 'mag' ? this.anchors.mag : this.anchors.guard, out);
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObs.disconnect();
    this.timer.disconnect();
    for (const d of this.disposables) d.dispose();
    this.gunModel?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
