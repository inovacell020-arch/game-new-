import * as THREE from 'three';
import { PLAYER, type PlayerInput } from './player';

// Física própria, leve e determinística, para um mapa feito de caixas.
// - Jogador = caixa (AABB) que desliza contra as paredes, eixo por eixo.
// - Passo fixo de 1/120 s: o resultado não muda com o FPS e quedas de quadro
//   não fazem o jogador atravessar paredes.
// (Rapier foi testado, mas o controlador de personagem dele afundava no chão
//  em várias versões; fica para objetos dinâmicos numa etapa futura.)

export const FIXED_STEP = 1 / 120;
const MAX_FRAME = 0.1;
const MAX_FALL = 25;
const EPS = 1e-4;

export interface RayHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  /** caixa atingida (null = chão) */
  box: THREE.Box3 | null;
}

const _box = new THREE.Box3();
const _min = new THREE.Vector3(), _max = new THREE.Vector3();

export class PlayerBody {
  readonly feet = new THREE.Vector3();
  /** posição no passo anterior (para interpolar a câmera) */
  readonly prevFeet = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  grounded = false;
  height: number = PLAYER.stand;
  private input: PlayerInput = { forward: 0, right: 0, jump: false, crouch: false, sprint: false, yaw: 0 };
  private jumpHeld = false;

  constructor(private colliders: readonly THREE.Box3[], spawn: THREE.Vector3) {
    this.feet.copy(spawn);
    this.prevFeet.copy(spawn);
  }

  setInput(i: PlayerInput) { this.input = { ...i }; }

  /** Caixa do jogador numa posição (pés) e altura. */
  private aabb(x: number, y: number, z: number, h = this.height) {
    const r = PLAYER.radius;
    return _box.set(_min.set(x - r, y, z - r), _max.set(x + r, y + h, z + r));
  }

  private blocker(x: number, y: number, z: number, h = this.height): THREE.Box3 | null {
    const b = this.aabb(x, y, z, h);
    for (const c of this.colliders) if (c.intersectsBox(b) && overlapsStrict(c, b)) return c;
    return null;
  }

  private moveHorizontal(axis: 'x' | 'z', amount: number) {
    if (!amount) return;
    const p = this.feet;
    const nx = axis === 'x' ? p.x + amount : p.x, nz = axis === 'z' ? p.z + amount : p.z;
    const c = this.blocker(nx, p.y, nz);
    if (!c) { p.x = nx; p.z = nz; return; }
    // degrau baixo: sobe se houver espaço
    const rise = c.max.y - p.y;
    if (this.grounded && rise > 0 && rise <= PLAYER.step && !this.blocker(nx, c.max.y + EPS, nz)) {
      p.set(nx, c.max.y + EPS, nz); return;
    }
    // encosta na parede
    const r = PLAYER.radius;
    if (axis === 'x') p.x = amount > 0 ? c.min.x - r - EPS : c.max.x + r + EPS;
    else p.z = amount > 0 ? c.min.z - r - EPS : c.max.z + r + EPS;
    this.velocity[axis] = 0;
  }

  private moveVertical(amount: number) {
    const p = this.feet;
    let ny = p.y + amount;
    this.grounded = false;
    if (ny <= 0) { ny = 0; this.grounded = amount <= 0; if (this.velocity.y < 0) this.velocity.y = 0; }
    const c = this.blocker(p.x, ny, p.z);
    if (c) {
      if (amount <= 0) { ny = c.max.y + EPS; this.grounded = true; }
      else ny = c.min.y - this.height - EPS;
      this.velocity.y = 0;
    }
    p.y = ny;
  }

  private resize(target: number, dt: number) {
    if (Math.abs(target - this.height) < 1e-4) return;
    const rate = 6 * dt;
    const next = target > this.height ? Math.min(target, this.height + rate) : Math.max(target, this.height - rate);
    if (next > this.height && this.blocker(this.feet.x, this.feet.y, this.feet.z, next)) return; // teto
    this.height = next;
  }

  step(dt: number) {
    this.prevFeet.copy(this.feet);
    const i = this.input;
    this.resize(i.crouch ? PLAYER.crouch : PLAYER.stand, dt);
    const crouched = this.height < PLAYER.stand - 0.05;
    const speed = (crouched ? PLAYER.crouchSpeed : i.sprint && i.forward > 0 ? PLAYER.run : PLAYER.walk) * (i.speedMult ?? 1);

    const wish = new THREE.Vector3(i.right, 0, -i.forward);
    if (wish.lengthSq() > 1) wish.normalize();
    wish.applyAxisAngle(new THREE.Vector3(0, 1, 0), i.yaw).multiplyScalar(speed);
    const k = Math.min(1, (this.grounded ? 14 : 2.5) * dt);
    this.velocity.x += (wish.x - this.velocity.x) * k;
    this.velocity.z += (wish.z - this.velocity.z) * k;

    if (this.grounded && i.jump && !this.jumpHeld && !crouched) { this.velocity.y = PLAYER.jump; this.grounded = false; }
    this.jumpHeld = i.jump;
    this.velocity.y = Math.max(-MAX_FALL, this.velocity.y - PLAYER.gravity * dt);

    this.moveHorizontal('x', this.velocity.x * dt);
    this.moveHorizontal('z', this.velocity.z * dt);
    this.moveVertical(this.velocity.y * dt);
  }

  get speed() { return Math.hypot(this.velocity.x, this.velocity.z); }
}

/** intersectsBox conta encostar como colisão; aqui exigimos sobreposição real. */
function overlapsStrict(a: THREE.Box3, b: THREE.Box3) {
  return a.max.x > b.min.x + 1e-6 && a.min.x < b.max.x - 1e-6 &&
    a.max.y > b.min.y + 1e-6 && a.min.y < b.max.y - 1e-6 &&
    a.max.z > b.min.z + 1e-6 && a.min.z < b.max.z - 1e-6;
}

export class PhysicsWorld {
  readonly player: PlayerBody;
  private acc = 0;
  private ray = new THREE.Ray();

  /** colliders: caixas estáticas do mapa; chão infinito em y=0. */
  constructor(readonly colliders: readonly THREE.Box3[], spawn: THREE.Vector3) {
    this.player = new PlayerBody(colliders, spawn);
  }

  /**
   * Quanto do próximo passo já passou (0..1). Use para interpolar a câmera
   * entre prevFeet e feet: sem isso, monitores de 144/165 Hz "engasgam".
   */
  get alpha() { return this.acc / FIXED_STEP; }

  /** Posição suave dos pés para desenhar a câmera neste quadro. */
  renderFeet(out = new THREE.Vector3()) { return out.lerpVectors(this.player.prevFeet, this.player.feet, this.alpha); }

  /** Avança o tempo real do quadro em passos fixos. Retorna quantos passos rodaram. */
  update(frameDt: number) {
    this.acc += Math.min(frameDt, MAX_FRAME);
    let n = 0;
    while (this.acc >= FIXED_STEP - 1e-9) { this.player.step(FIXED_STEP); this.acc -= FIXED_STEP; n++; }
    return n;
  }

  /** Raio de tiro contra as caixas e o chão. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
    const ray = this.ray.set(origin, dir.clone().normalize());
    let best: RayHit | null = null;
    const p = new THREE.Vector3();
    for (const c of this.colliders) {
      if (c.containsPoint(origin)) continue;
      if (!ray.intersectBox(c, p)) continue;
      const d = p.distanceTo(origin);
      if (d <= maxDist && (!best || d < best.distance)) best = { point: p.clone(), normal: boxNormal(c, p), distance: d, box: c };
    }
    if (ray.direction.y < 0 && origin.y > 0) {
      const d = -origin.y / ray.direction.y;
      if (d <= maxDist && (!best || d < best.distance)) best = { point: ray.at(d, new THREE.Vector3()), normal: new THREE.Vector3(0, 1, 0), distance: d, box: null };
    }
    return best;
  }
}

function boxNormal(b: THREE.Box3, p: THREE.Vector3) {
  const faces: [number, THREE.Vector3][] = [
    [Math.abs(p.x - b.min.x), new THREE.Vector3(-1, 0, 0)], [Math.abs(p.x - b.max.x), new THREE.Vector3(1, 0, 0)],
    [Math.abs(p.y - b.min.y), new THREE.Vector3(0, -1, 0)], [Math.abs(p.y - b.max.y), new THREE.Vector3(0, 1, 0)],
    [Math.abs(p.z - b.min.z), new THREE.Vector3(0, 0, -1)], [Math.abs(p.z - b.max.z), new THREE.Vector3(0, 0, 1)],
  ];
  faces.sort((a, b2) => a[0] - b2[0]);
  return faces[0][1];
}
