import * as THREE from 'three';
import { WeaponState } from '../core/weaponState';
import { WEAPONS, WEAPON_ORDER, zoneDamage, type WeaponDef, type WeaponId } from '../core/weapons';
import type { HitZone } from '../core/bots';
import { Recoil } from '../core/recoil';
import type { PhysicsWorld } from '../core/physics';
import type { Destructibles } from '../world/destructibles';
import type { Surface } from '../world/surfaces';
import { flashTexture } from '../world/textures';
import { buildWeaponModel, type WeaponModel } from './weaponModels';
import type { Effects } from './effects';
import type { Sfx } from './audio';

// Arsenal do jogador: fuzil, escopeta e pistola. Troca com 1/2/3, roda do
// mouse ou Q (última arma). Cada tiro: raio(s) com abertura, recuo de câmera
// com mola, tremor, clarão + luz, fumaça, cápsula ejetada, efeito de impacto
// pelo material e dano nos objetos destrutíveis.

const SWAP_TIME = 0.32;
const SHELL_COLOR: Record<WeaponId, number> = { rifle: 0xc9a14a, shotgun: 0xa3262a, pistol: 0xc9a14a };

export interface ArsenalDeps {
  camera: THREE.PerspectiveCamera;
  /** câmera da passada da arma (campo de visão próprio) */
  viewCamera: THREE.PerspectiveCamera;
  physics: PhysicsWorld;
  effects: Effects;
  sfx: Sfx;
  destructibles: Destructibles;
  surfaces: ReadonlyMap<THREE.Box3, Surface>;
  /** colisores que só aproximam a forma: sem marca de tiro */
  noDecal: ReadonlySet<THREE.Box3>;
  /** alvos vivos (bots): o raio testa as partes do corpo */
  targets?: (ray: THREE.Ray, maxDist: number) => TargetHit | null;
}

export interface TargetHit {
  distance: number;
  point: THREE.Vector3;
  zone: HitZone;
  /** aplica o dano; retorna true se matou */
  apply(damage: number, from: THREE.Vector3): boolean;
}

export class Arsenal {
  readonly states: Record<WeaponId, WeaponState>;
  readonly recoil = new Recoil();
  private models: Record<WeaponId, WeaponModel>;
  current: WeaponId = 'rifle';
  private pending: WeaponId | null = null;
  private previous: WeaponId = 'pistol';
  /** 0 = arma em posição, 1 = abaixada (troca) */
  private lower = 0;
  private kick = 0;
  private slideKick = 0;
  private flash: THREE.Sprite;
  private flashLight: THREE.PointLight;
  private worldFlash: THREE.PointLight;
  private flashScale = 1;
  private flashBase = 1;
  private kickRoll = 0;
  private ndc = new THREE.Vector3();
  private flashLife = 0;
  private trigger = false;
  private dryLatch = false;
  private reloadStage = 0;
  private moveSpeed = 0;
  shotsFired = 0;
  /** chamado a cada disparo (subida permanente da mira fica com quem chama) */
  onShot: (def: WeaponDef) => void = () => {};
  /** acertou um alvo (marcador de acerto, aviso de abate) */
  onHit: (zone: HitZone, killed: boolean, point: THREE.Vector3) => void = () => {};
  private ray = new THREE.Ray();
  private v = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private origin = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private right = new THREE.Vector3();

  constructor(private d: ArsenalDeps) {
    const states = {} as Record<WeaponId, WeaponState>;
    const models = {} as Record<WeaponId, WeaponModel>;
    for (const id of WEAPON_ORDER) {
      const w = WEAPONS[id];
      states[id] = new WeaponState({ magSize: w.magSize, reserve: w.reserve, fireInterval: w.fireInterval, reloadTime: w.reloadTime, automatic: w.automatic });
      models[id] = buildWeaponModel(id);
      models[id].group.visible = id === this.current;
      d.viewCamera.add(models[id].group);
    }
    this.states = states; this.models = models;

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = false;
    this.flashLight = new THREE.PointLight(0xffa850, 0, 3, 2); // ilumina a arma
    // e outra luz no mundo, logo à frente da câmera, ilumina o ambiente
    this.worldFlash = new THREE.PointLight(0xffa850, 0, 7, 2);
    this.worldFlash.position.set(0.25, -0.1, -0.9);
    d.camera.add(this.worldFlash);
    this.attachFlash();
  }

  get def() { return WEAPONS[this.current]; }
  get state() { return this.states[this.current]; }
  get decalCount() { return this.d.effects.decalCount; }

  private attachFlash() {
    const m = this.models[this.current];
    m.group.add(this.flash, this.flashLight);
    this.flash.position.copy(m.muzzle).z -= 0.04;
    this.flashLight.position.copy(m.muzzle).z -= 0.1;
    const big = this.current === 'shotgun' ? 0.34 : this.current === 'rifle' ? 0.24 : 0.16;
    this.flashBase = big / m.group.scale.x;
  }

  setTrigger(on: boolean) {
    this.trigger = on;
    if (!on) this.dryLatch = false;
  }

  /** reaparecer: todas as armas cheias, volta para o fuzil */
  refill() {
    for (const s of Object.values(this.states)) s.refill();
    this.trigger = false; this.dryLatch = false; this.reloadStage = 0;
    this.pending = null; this.lower = 0;
    if (this.current !== 'rifle') {
      this.models[this.current].group.visible = false;
      this.previous = this.current; this.current = 'rifle';
      this.models.rifle.group.visible = true;
      this.attachFlash();
    }
  }

  reload() { if (!this.pending && this.state.reload()) this.reloadStage = 0; }

  select(id: WeaponId) {
    if (id === this.pending) return;
    if (id === this.current) { this.pending = null; return; } // desistiu da troca no meio
    this.pending = id;
    this.state.trigger = false;
    this.d.sfx.swap();
  }
  selectSlot(slot: number) { const id = WEAPON_ORDER[slot - 1]; if (id) this.select(id); }
  cycle(step: number) {
    const base = this.pending ?? this.current;
    const i = WEAPON_ORDER.indexOf(base);
    this.select(WEAPON_ORDER[(i + step + WEAPON_ORDER.length) % WEAPON_ORDER.length]);
  }
  quickSwitch() { this.select(this.previous); }

  private fire() {
    const def = this.def, m = this.models[this.current], cam = this.d.camera;
    this.shotsFired++;
    this.kick = 1; this.slideKick = 1;
    this.flashLife = this.current === 'shotgun' ? 0.07 : 0.045;
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashScale = 0.8 + Math.random() * 0.45;
    this.kickRoll = (Math.random() < 0.5 ? -1 : 1) * (0.008 + Math.random() * 0.01); // ×4 ao aplicar: giro de ~2–4°
    this.recoil.kick(def.kickPitch, def.kickYaw, def.shake);
    this.d.sfx.shot(this.current);
    this.onShot(def);

    cam.getWorldQuaternion(this.quat);
    cam.getWorldPosition(this.origin);
    const spread = def.spread + Math.min(1, this.moveSpeed / 7) * def.moveSpread;
    let impactSound = false;
    for (let p = 0; p < def.pellets; p++) {
      // abertura em disco (uniforme), não em quadrado
      const r = spread * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      this.dir.set(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyQuaternion(this.quat);
      const hit = this.d.physics.raycast(this.origin, this.dir, def.range);
      // alvo na frente da parede? (a parede protege quem está atrás dela)
      const t = this.d.targets?.(this.ray.set(this.origin, this.dir), hit ? hit.distance : def.range);
      if (t) {
        const killed = t.apply(zoneDamage(this.current, t.zone), this.origin);
        this.d.effects.blood(t.point, this.dir);
        this.onHit(t.zone, killed, t.point);
        continue;
      }
      if (!hit) continue;
      const surface: Surface = hit.box ? this.d.surfaces.get(hit.box) ?? 'concrete' : 'concrete';
      this.d.effects.impact(surface, hit.point, hit.normal);
      let broke = false;
      if (hit.box && this.d.destructibles.has(hit.box)) broke = this.d.destructibles.hit(hit.box, this.dir, def.damage);
      else if (!(hit.box && this.d.noDecal.has(hit.box))) this.d.effects.decal(hit.point, hit.normal);
      // um som de impacto por disparo (9 bagos juntos estourariam o volume);
      // se quebrou, o som da quebra já toca
      if (!impactSound && !broke) this.d.sfx.impact(surface, hit.distance);
      impactSound = true;
    }

    // fumaça na boca do cano e cápsula para a direita
    const muzzle = this.toWorld(m.muzzle);
    const fwd = this.dir.set(0, 0, -1).applyQuaternion(this.quat).clone();
    this.d.effects.muzzle(muzzle, fwd, this.current !== 'pistol');
    const ej = this.toWorld(m.ejector);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    const vel = this.right.clone().multiplyScalar(2.2 + Math.random()).add(this.v.set(0, 1.8 + Math.random(), 0)).addScaledVector(fwd, 0.4);
    this.d.effects.shell(ej, vel, SHELL_COLOR[this.current]);
  }

  private marks() { return this.current === 'shotgun' ? [0.2, 0.45, 0.7, 0.9] : [0.15, 0.6, 0.85]; }

  /**
   * Ponto do modelo da arma -> ponto no mundo que aparece no mesmo lugar da tela.
   * A arma usa outra câmera (outro campo de visão), então converte pela tela:
   * mesma posição na tela e mesma distância da câmera.
   */
  private toWorld(local: THREE.Vector3) {
    const m = this.models[this.current], vc = this.d.viewCamera, cam = this.d.camera;
    m.group.updateWorldMatrix(true, false);
    const pv = m.group.localToWorld(this.v.copy(local)); // espaço da câmera da arma
    const depth = -pv.z;
    this.ndc.copy(pv).applyMatrix4(vc.projectionMatrix);
    // raio da câmera do mundo passando pelo mesmo ponto da tela, cortado na mesma profundidade
    const dirCam = new THREE.Vector3(this.ndc.x, this.ndc.y, 0.5).applyMatrix4(cam.projectionMatrixInverse);
    dirCam.multiplyScalar(depth / -dirCam.z);
    return dirCam.applyMatrix4(cam.matrixWorld);
  }

  /** etapas do som de recarga ao longo da animação */
  private reloadSounds() {
    const s = this.state;
    if (!s.reloading) { this.reloadStage = 0; return; }
    const p = s.reloadProgress;
    const marks = this.marks();
    while (this.reloadStage < marks.length && p >= marks[this.reloadStage]) {
      const last = this.reloadStage === marks.length - 1;
      this.d.sfx.reload(this.current === 'shotgun' ? (last ? 'bolt' : 'in') : (['out', 'in', 'bolt'] as const)[this.reloadStage]);
      this.reloadStage++;
    }
  }

  update(dt: number, moveSpeed: number, look: { dx: number; dy: number }) {
    this.moveSpeed = moveSpeed;
    // troca: abaixa a arma atual, troca o modelo, levanta a nova
    if (this.pending) {
      this.lower = Math.min(1, this.lower + dt / (SWAP_TIME / 2));
      if (this.lower >= 1) {
        this.models[this.current].group.visible = false;
        this.previous = this.current;
        this.current = this.pending; this.pending = null;
        this.models[this.current].group.visible = true;
        this.attachFlash();
        // voltou para uma arma no meio da recarga: não repete os sons que já passaram
        const prog = this.state.reloadProgress;
        this.reloadStage = this.state.reloading ? this.marks().filter((m) => prog >= m).length : 0;
      }
    } else this.lower = Math.max(0, this.lower - dt / (SWAP_TIME / 2));

    const s = this.state;
    const ready = !this.pending && this.lower < 0.3;
    s.trigger = this.trigger && ready;
    if (ready && this.trigger && s.ammo === 0 && !s.reloading && !this.dryLatch) {
      this.dryLatch = true;
      if (s.reserve === 0) this.d.sfx.dryFire();
    }
    const shots = s.update(dt);
    for (let i = 0; i < shots; i++) this.fire();
    this.reloadSounds();

    this.recoil.update(dt);
    this.kick = Math.max(0, this.kick - dt * (this.current === 'shotgun' ? 5 : 9));
    this.slideKick = Math.max(0, this.slideKick - dt * (this.current === 'shotgun' ? 2.2 : 14));
    this.flashLife -= dt;
    const fl = this.flashLife > 0;
    this.flash.visible = fl;
    // pico no primeiro quadro, some nos seguintes
    if (fl) this.flash.scale.setScalar(this.flashBase * this.flashScale * (0.6 + 0.4 * Math.min(1, this.flashLife / 0.03)));
    this.flashLight.intensity = fl ? (this.current === 'shotgun' ? 6 : 3.5) : 0;
    this.worldFlash.intensity = fl ? (this.current === 'shotgun' ? 14 : 8) : 0;

    const m = this.models[this.current];
    const t = performance.now() / 1000;
    const r = s.reloading ? Math.sin(s.reloadProgress * Math.PI) : 0;
    const sway = Math.min(1, moveSpeed / 7);
    const low = this.lower * this.lower;
    m.group.position.set(
      m.rest.x + Math.sin(t * 9) * 0.008 * sway - THREE.MathUtils.clamp(look.dx * 0.00005, -0.02, 0.02),
      m.rest.y + Math.abs(Math.cos(t * 9)) * 0.008 * sway - r * 0.12 - low * 0.25 + THREE.MathUtils.clamp(look.dy * 0.00004, -0.02, 0.02),
      m.rest.z + this.kick * m.kickBack,
    );
    // coice: sobe ~2.6° (escopeta ~7°, bem mais pesada), gira um pouco e volta em ~100 ms
    const k = this.kick * this.kick * (3 - 2 * this.kick); // suaviza a volta
    m.group.rotation.set(k * (this.current === 'shotgun' ? 0.12 : 0.045) - r * 0.5 - low * 0.6, 0, r * 0.4 + k * this.kickRoll * 4);
    // bomba da escopeta corre para trás e volta; ferrolho da pistola recua rápido
    const phase = 1 - this.slideKick; // 0 no tiro, 1 quando terminou
    const pump = THREE.MathUtils.clamp((phase - 0.5) / 0.5, 0, 1);
    const slideOffset = this.current === 'shotgun' ? (this.slideKick > 0 ? Math.sin(pump * Math.PI) * 0.09 : 0) : this.slideKick * 0.05;
    m.slide.position.z = slideOffset;
    if (m.mag) m.mag.position.y = s.reloading && s.reloadProgress > 0.15 && s.reloadProgress < 0.6 ? -0.3 : 0;
  }
}
