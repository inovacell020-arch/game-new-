// Esqueleto do personagem do lobby (sem renderizador): corpo de formas simples,
// arma do jogo na mão, coreografia com molas e IK de braços e pernas. Fica
// separado do preview para dar para testar sem WebGL (ex.: braço atravessando o peito).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CatalogEntry } from '../core/catalog';
import type { Character } from './data';
import { buildGun, type GunModel } from '../game/gunModels';
import { Choreographer, READY, Spring, type SupportTarget } from './pose';

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const UPPER_ARM = 0.33, FOREARM = 0.33;
/** a mão de apoio segura o guarda-mão no máximo a esta distância da empunhadura (armas longas) */
const MAX_GUARD = 0.36, MIN_GUARD = 0.17;
const THIGH = 0.44, SHIN = 0.42;
/** tornozelos plantados no chão (base de combate: pé do gatilho atrás) */
const FEET = [new THREE.Vector3(-0.15, 0.1, -0.1), new THREE.Vector3(0.14, 0.1, 0.1)];
const KNEE_POLE = [new THREE.Vector3(-0.25, 0, 1), new THREE.Vector3(0.2, 0, 1)];
const HIP_Y = 0.95;
/** ponto do bolso de pente no colete (espaço do corpo) */
const POUCH = new THREE.Vector3(0.34, 0.96, 0.12);
const CHEST = new THREE.Vector3(0.12, 1.28, 0.25);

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


/** tronco (colete) visto pela IK: o cotovelo é girado para fora dele */
const BODY = new THREE.Box3(new THREE.Vector3(-0.29, 0.95, -0.21), new THREE.Vector3(0.29, 1.46, 0.21));
const _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _axis = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Vector3();

function armHitsBody(S: THREE.Vector3, E: THREE.Vector3, T: THREE.Vector3): boolean {
  for (let i = 0; i <= 10; i++) {
    if (BODY.containsPoint(_p.lerpVectors(S, E, 0.15 + 0.085 * i))) return true;
    if (BODY.containsPoint(_p.lerpVectors(E, T, 0.1 * i))) return true;
  }
  return false;
}

/**
 * Se o braço atravessa o colete, gira o cotovelo em volta da linha ombro→mão
 * (a mão não sai do lugar) até sair, para o lado que leva o cotovelo para a frente.
 */
export function keepElbowOut(S: THREE.Vector3, T: THREE.Vector3, E: THREE.Vector3): boolean {
  if (!armHitsBody(S, E, T)) return true;
  _axis.subVectors(T, S).normalize();
  for (let k = 1; k <= 20; k++) {
    let best: number | null = null;
    for (const dir of [1, -1]) {
      _q.setFromAxisAngle(_axis, dir * k * 0.1);
      _e.subVectors(E, S).applyQuaternion(_q).add(S);
      if (!armHitsBody(S, _e, T) && (best === null || _e.z - _e.y > best)) { best = _e.z - _e.y; _p2.copy(_e); } // prefere cotovelo à frente e baixo
    }
    if (best !== null) { E.copy(_p2); return true; }
  }
  return false;
}


/** Leva um ponto que caiu dentro do colete (com folga) para a face mais próxima, por fora. */
export function pushOutOfBody(p: THREE.Vector3): void {
  const b = HAND_BOX;
  if (!b.containsPoint(p)) return;
  const d = [p.x - b.min.x, b.max.x - p.x, p.z - b.min.z, b.max.z - p.z, p.y - b.min.y];
  const i = d.indexOf(Math.min(...d));
  if (i === 0) p.x = b.min.x; else if (i === 1) p.x = b.max.x; else if (i === 2) p.z = b.min.z; else if (i === 3) p.z = b.max.z; else p.y = b.min.y;
}
const HAND_BOX = new THREE.Box3(new THREE.Vector3(-0.34, 0.93, -0.26), new THREE.Vector3(0.34, 1.45, 0.26));

export interface Leg { side: number; thigh: THREE.Group; shin: THREE.Group; boot: THREE.Group; hip: THREE.Vector3; knee: THREE.Vector3; foot: THREE.Vector3; pole: THREE.Vector3 }

export interface Arm { extra: number; pad: THREE.Mesh; base: THREE.Vector3; shoulder: THREE.Vector3; reach: number; upper: THREE.Group; fore: THREE.Group; pole: THREE.Vector3; elbow: THREE.Vector3; target: THREE.Vector3 }


export interface Mats { suit: THREE.MeshStandardMaterial; vest: THREE.MeshStandardMaterial; skin: THREE.MeshStandardMaterial; accent: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial }

export class Rig {
  readonly body = new THREE.Group();
  readonly head = new THREE.Group();
  readonly hip = new THREE.Group(); // quadril: abaixa, passa o peso, gira e inclina o tronco
  readonly upper = new THREE.Group(); // tronco para cima (coordenadas do corpo, filho do quadril)
  readonly anchors = { grip: new THREE.Object3D(), guard: new THREE.Object3D(), mag: new THREE.Object3D(), charge: new THREE.Object3D() };
  readonly arms: Arm[] = [];
  readonly legs: Leg[] = [];
  readonly choreo: Choreographer;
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
  readonly mats: Mats;
  readonly gunHolder = new THREE.Group();
  private gunModel: GunModel | null = null;
  private readonly disposables: { dispose(): void }[] = [];

  /** a arma fica do lado da mão do gatilho (somado à posição de cada pose) */
  gunShift = new THREE.Vector3(-0.17, 0, 0.04);

  constructor(private readonly rand: () => number = Math.random) {
    this.choreo = new Choreographer(rand);
    const m = (color: number, roughness = 0.85, metalness = 0) => this.track(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
    this.mats = { suit: m(0), vest: m(0), skin: m(0, 0.7), accent: m(0, 0.5), dark: m(0x141516, 0.9) };
    this.mats.accent.emissiveIntensity = 0.6;
    this.buildCharacter();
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
      const shoulder = new THREE.Vector3(0.31 * side, 1.42, 0.02);
      const pad = this.part(u, this.geo(0.14, 0.13, 0.15, 0.045), vest, shoulder.x, shoulder.y - 0.02, shoulder.z); // ombreira
      const upperArm = new THREE.Group(), fore = new THREE.Group();
      this.part(upperArm, this.geo(0.11, UPPER_ARM, 0.12), suit, 0, -UPPER_ARM / 2, 0);
      this.part(fore, this.geo(0.1, FOREARM - 0.04, 0.11), suit, 0, -(FOREARM - 0.04) / 2, 0);
      this.part(fore, this.geo(0.085, 0.07, 0.1, 0.03), accent, 0, -FOREARM + 0.05, 0); // punho
      this.part(fore, this.geo(0.09, 0.1, 0.1, 0.035), dark, 0, -FOREARM, 0); // luva
      u.add(upperArm, fore);
      // mão do gatilho (lado -x) dobra para baixo e para fora; a de apoio, para baixo
      const pole = side < 0 ? new THREE.Vector3(-0.7, -1, -0.3) : new THREE.Vector3(0.4, -0.6, 1);
      // o ombro avança um pouco para alcançar (escápula); a ombreira vai junto
      this.arms.push({ extra: 0, base: shoulder.clone(), shoulder, reach: side < 0 ? 0.05 : 0.18, pad, upper: upperArm, fore, pole, elbow: new THREE.Vector3(), target: new THREE.Vector3() });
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
    // arma comprida: a mão vem para mais perto do corpo no guarda-mão
    const g = this.anchors.guard.position, base = this.anchors.grip.position;
    if (g.z - base.z > MAX_GUARD) g.z = base.z + MAX_GUARD;
    // arma curta: a mão de apoio fica um pouco à frente (senão o braço cola no peito)
    if (g.z - base.z < MIN_GUARD) g.z = base.z + MIN_GUARD;
    // pente dentro da empunhadura (submetralhadora compacta): a mão pega na frente dele
    const mg = this.anchors.mag.position;
    if (mg.z - base.z < 0.08) mg.z = base.z + 0.08;
    place(this.anchors.mag, m.anchors.mag, 0.03);
    // alavanca de manejo: em cima, logo à frente da empunhadura
    this.anchors.charge.position.copy(this.anchors.grip.position).add(new THREE.Vector3(0.05, 0.12, 0.06));
    this.gunHolder.add(wrap, this.anchors.grip, this.anchors.guard, this.anchors.mag, this.anchors.charge);
    this.choreo.play('inspect'); // trocou de arma: confere a nova
  }

  /** Segue a pose da coreografia (com molas), põe vida no corpo parado e prende mãos e pés (IK). */
  animate(dt: number, t: number): void {
    const target = this.choreo.update(dt);
    const busy = this.choreo.current !== null;
    const id = this.idle, sp = this.sp;
    // parado: de tempos em tempos passa o peso para o outro pé e corre os olhos
    if ((id.shiftIn -= dt) <= 0) { id.shift = (this.rand() * 2 - 1) * 0.035; id.shiftIn = 2.5 + this.rand() * 3.5; }
    if ((id.lookIn -= dt) <= 0) { id.look = [(this.rand() * 2 - 1) * 0.22, (this.rand() * 2 - 1) * 0.07]; id.lookIn = 1 + this.rand() * 2.2; }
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
    this.gunHolder.position.set(gun[0], gun[1] + breath * 0.005, gun[2]).add(this.gunShift);
    this.gunHolder.rotation.set(gun[3] + breath * 0.012 + hold, gun[4] + hold * 0.8, gun[5]);
    // cabeça estabiliza: desfaz parte do giro e da inclinação do tronco
    this.head.rotation.set(headPitch - (pitch + crouch * 0.6) * 0.6, headYaw - twist * 0.35, -lean * 0.7);
    this.body.updateMatrixWorld(true);
    // mãos
    const [trigger, support] = this.arms;
    this.toUpper(this.anchors.grip, trigger.target);
    const want = this.supportPoint(target.support, _w);
    if (!this.supportInit) { sp.support.forEach((s, i) => { s.x = want.getComponent(i); }); this.supportInit = true; }
    support.target.set(sp.support[0].update(want.x, dt), sp.support[1].update(want.y, dt), sp.support[2].update(want.z, dt));
    pushOutOfBody(support.target); // indo do pente para o bolso a mão contorna o colete, não atravessa
    for (const arm of this.arms) {
      // ombro vai na direção da mão quando o alvo está longe
      _v.subVectors(arm.target, arm.base);
      const need = THREE.MathUtils.clamp(_v.length() - (UPPER_ARM + FOREARM) * 0.8, 0, arm.reach);
      // a escápula leva o ombro para a frente (nunca para dentro do colete)
      _v.normalize(); _v.x = Math.sign(arm.base.x) * Math.max(0, _v.x * Math.sign(arm.base.x)); _v.z = Math.max(_v.z, 0.5); _v.normalize();
      arm.shoulder.copy(arm.base).addScaledVector(_v, need);
      arm.pad.position.set(arm.shoulder.x, arm.shoulder.y - 0.02, arm.shoulder.z);
      // não tem jeito de girar o cotovelo para fora: leva o ombro mais à frente e tenta de novo
      // (o avanço extra some devagar, para o ombro não ficar pulando)
      arm.extra = Math.max(0, arm.extra - dt * 0.15);
      arm.shoulder.z += arm.extra;
      for (let tries = 0; tries < 4; tries++) {
        solveElbow(arm.shoulder, arm.target, UPPER_ARM, FOREARM, arm.pole, arm.elbow);
        if (keepElbowOut(arm.shoulder, arm.target, arm.elbow)) break;
        if (arm.extra >= 0.12) break; // limite: o ombro não sai do corpo
        arm.shoulder.z += 0.04; arm.extra += 0.04;
      }
      arm.pad.position.z = arm.shoulder.z;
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
    for (const d of this.disposables) d.dispose();
    this.gunModel?.dispose();
  }
}
