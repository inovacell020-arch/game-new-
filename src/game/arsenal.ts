import * as THREE from 'three';
import { WeaponState } from '../core/weaponState';
import { GRENADES, WEAPONS, zoneDamage, type GrenadeDef, type WeaponDef, type WeaponId } from '../core/weapons';
import type { Loadout } from '../core/loadout';
import type { HitZone } from '../core/bots';
import { Recoil } from '../core/recoil';
import type { PhysicsWorld } from '../core/physics';
import type { Destructibles } from '../world/destructibles';
import type { Surface } from '../world/surfaces';
import { flashTexture } from '../world/textures';
import { buildGun, type GunModel } from './gunModels';
import type { Effects } from './effects';
import type { ShotSound, Sfx } from './audio';

// Arsenal do jogador, montado com o equipamento escolhido no Armazém:
// 1 = principal, 2 = secundária, 3 (ou 4) = granadas (apertar de novo troca o tipo).
// Roda do mouse passa por todas; Q volta para a anterior.
// Botão direito mira (luneta nas armas de precisão). Granada: segura o
// botão esquerdo para tirar o pino e solta para lançar (botão direito = lançar baixo).
// Cada tiro: raio(s) com abertura, recuo de câmera com mola, tremor, clarão +
// luz, fumaça, cápsula ejetada, efeito de impacto pelo material e dano nos destrutíveis.

const SWAP_TIME = 0.32;
const AIM_TIME = 0.16;
const THROW_TIME = 0.32;
/** instante do lançamento dentro da animação (a mão já foi para a frente) */
const RELEASE_AT = 0.11;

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

export interface HudInfo {
  name: string;
  /** 1 principal, 2 secundária, 3 granada */
  slot: 1 | 2 | 3;
  ammo: number;
  mag: number;
  reserve: number;
  reloading: boolean;
}

export function shotSound(d: WeaponDef): ShotSound {
  if (d.suppressed) return 'suppressed';
  if (d.cls === 'shotgun') return d.id === 'shotgun' ? 'shotgun' : 'shotgun-auto';
  if (d.cls === 'pistol') return d.damage >= 40 ? 'heavy-pistol' : 'pistol';
  return d.cls === 'sniper' || d.cls === 'mg' || d.cls === 'smg' ? d.cls : 'rifle';
}

const SHELL_COLOR = (d: WeaponDef) => (d.cls === 'shotgun' ? 0xa3262a : 0xc9a14a);
const FLASH_SIZE = (d: WeaponDef) => (d.suppressed ? 0.07 : d.cls === 'shotgun' ? 0.34 : d.cls === 'sniper' || d.cls === 'mg' ? 0.28 : d.cls === 'rifle' ? 0.24 : d.cls === 'smg' ? 0.19 : 0.16);
const HEAVY = (d: WeaponDef) => d.cls === 'shotgun' || d.cls === 'sniper';

/** estado vazio para quando a mão está com granada (quem lê `state` não quebra) */
const IDLE_STATE = new WeaponState({ magSize: 1, reserve: 0, fireInterval: 1, reloadTime: 1 });

export class Arsenal {
  /** armas de fogo do equipamento: [principal, secundária] */
  readonly guns: WeaponId[];
  readonly states: Record<WeaponId, WeaponState> = {};
  readonly recoil = new Recoil();
  private models: Record<string, GunModel> = {};
  /** granadas que ainda tem (ids do catálogo, pode repetir) */
  grenades: string[] = [];
  current: string;
  private pending: string | null = null;
  private previous: string;
  /** 0 = arma em posição, 1 = abaixada (troca) */
  private lower = 0;
  private kick = 0;
  private slideKick = 0;
  private flash: THREE.Sprite;
  private flashLight: THREE.PointLight;
  private flashScale = 1;
  private flashBase = 1;
  private kickRoll = 0;
  private ndc = new THREE.Vector3();
  private flashLife = 0;
  private trigger = false;
  private dryLatch = false;
  private reloadStage = 0;
  private moveSpeed = 0;
  /** botão direito segurado */
  private aimHeld = false;
  /** 0 = quadril, 1 = mirando */
  aimT = 0;
  /** ferrolho de precisão: tira a luneta por um instante depois do tiro */
  private boltT = 0;
  /** granada: 0 = parada, 1 = pino tirado (segurando), 2 = lançando */
  private throwStage = 0;
  private throwT = 0;
  private throwSoft = false;
  shotsFired = 0;
  /** chamado a cada disparo (subida permanente da mira fica com quem chama) */
  onShot: (def: WeaponDef) => void = () => {};
  /** acertou um alvo (marcador de acerto, aviso de abate) */
  onHit: (zone: HitZone, killed: boolean, point: THREE.Vector3) => void = () => {};
  /** soltou uma granada: quem chama cria o objeto no mundo (dir = olhar, soft = lançamento baixo) */
  onThrow: (g: GrenadeDef, from: THREE.Vector3, dir: THREE.Vector3, soft: boolean) => void = () => {};
  private ray = new THREE.Ray();
  private v = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private origin = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private right = new THREE.Vector3();

  constructor(private d: ArsenalDeps, private loadout: Loadout) {
    this.guns = [loadout.primary, loadout.secondary].filter((id) => WEAPONS[id]);
    if (this.guns.length === 0) this.guns.push('rifle');
    for (const id of this.guns) {
      const w = WEAPONS[id];
      this.states[id] = new WeaponState({ magSize: w.magSize, reserve: w.reserve, fireInterval: w.fireInterval, reloadTime: w.reloadTime, automatic: w.automatic });
    }
    for (const id of [...this.guns, ...new Set(loadout.grenades)]) {
      if (this.models[id]) continue;
      const m = buildGun(id);
      m.group.visible = false;
      d.viewCamera.add(m.group);
      this.models[id] = m;
    }
    this.grenades = loadout.grenades.filter((g) => GRENADES[g]);
    this.current = this.guns[0];
    this.previous = this.guns[1] ?? this.guns[0];
    this.models[this.current].group.visible = true;

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = false;
    this.flashLight = new THREE.PointLight(0xffa850, 0, 3, 2); // ilumina a arma
    this.attachFlash();
  }

  get isGrenade() { return !WEAPONS[this.current]; }
  /** definição da arma de fogo atual (com granada na mão: a última arma de fogo) */
  get def(): WeaponDef { return WEAPONS[this.isGrenade ? this.lastGun : this.current]; }
  get state(): WeaponState { return this.isGrenade ? IDLE_STATE : this.states[this.current]; }
  get decalCount() { return this.d.effects.decalCount; }
  private get lastGun() { return WEAPONS[this.previous] ? this.previous : this.guns[0]; }
  private get model() { return this.models[this.current]; }

  /** aproximação da câmera agora (1 = nenhuma) */
  get zoom() {
    if (this.isGrenade) return 1;
    const z = this.def.zoom, t = this.aimT;
    // luneta: só aproxima no fim (a luneta "encosta no olho")
    return this.def.scoped ? (t > 0.85 ? z : 1 + (z - 1) * t * 0.15) : 1 + (z - 1) * t;
  }
  /** luneta cobrindo a tela */
  get scoped() { return !this.isGrenade && this.def.scoped && this.aimT > 0.85; }

  get hud(): HudInfo {
    if (this.isGrenade) {
      const g = GRENADES[this.current];
      const n = this.grenades.filter((x) => x === this.current).length;
      return { name: g.name, slot: 3, ammo: n, mag: Math.max(1, n), reserve: this.grenades.length - n, reloading: false };
    }
    const s = this.states[this.current], d = WEAPONS[this.current];
    return { name: d.name, slot: d.slot, ammo: s.ammo, mag: d.magSize, reserve: s.reserve, reloading: s.reloading };
  }

  private attachFlash() {
    const m = this.model;
    m.group.add(this.flash, this.flashLight);
    this.flash.position.copy(m.muzzle).z -= 0.04;
    this.flashLight.position.copy(m.muzzle).z -= 0.1;
    this.flashBase = (this.isGrenade ? 0.1 : FLASH_SIZE(this.def)) / m.group.scale.x;
  }

  setTrigger(on: boolean) {
    if (this.isGrenade) {
      if (on && !this.trigger) this.pullPin(false);
      else if (!on && this.trigger && this.throwStage === 1 && !this.throwSoft) this.release();
    }
    this.trigger = on;
    if (!on) this.dryLatch = false;
  }

  /** botão direito: mira; com granada na mão, lançamento baixo */
  setAim(on: boolean) {
    if (this.isGrenade) {
      if (on && !this.aimHeld) this.pullPin(true);
      else if (!on && this.aimHeld && this.throwStage === 1 && this.throwSoft) this.release();
    }
    this.aimHeld = on;
  }

  private pullPin(soft: boolean) {
    if (this.throwStage !== 0 || this.pending || this.lower > 0.3) return;
    this.throwStage = 1; this.throwT = 0; this.throwSoft = soft;
    this.d.sfx.pin();
  }

  private release() { this.throwStage = 2; this.throwT = 0; this.d.sfx.toss(); }

  /** reaparecer: armas cheias, granadas de volta, mão na principal */
  refill() {
    for (const s of Object.values(this.states)) s.refill();
    this.grenades = this.loadout.grenades.filter((g) => GRENADES[g]);
    this.trigger = false; this.aimHeld = false; this.dryLatch = false; this.reloadStage = 0;
    this.pending = null; this.lower = 0; this.aimT = 0; this.throwStage = 0; this.boltT = 0;
    if (this.current !== this.guns[0]) this.swapNow(this.guns[0]);
  }

  reload() { if (!this.pending && !this.isGrenade && this.state.reload()) this.reloadStage = 0; }

  select(id: string) {
    if (!this.models[id] || this.throwStage === 2) return;
    if (GRENADES[id] && !this.grenades.includes(id)) return;
    if (id === this.pending) return;
    if (id === this.current) { this.pending = null; return; } // desistiu da troca no meio
    this.pending = id;
    this.state.trigger = false;
    this.throwStage = 0; // guardou a granada com o pino: põe o pino de volta
    this.d.sfx.swap();
  }

  /** tipos de granada que ainda tem, na ordem do equipamento */
  private grenadeTypes() { return [...new Set(this.grenades)]; }

  selectSlot(slot: number) {
    if (slot === 1 || slot === 2) { const id = this.guns[slot - 1]; if (id) this.select(id); return; }
    const types = this.grenadeTypes();
    if (!types.length) { this.d.sfx.dryFire(); return; }
    const base = this.pending ?? this.current;
    const i = types.indexOf(base);
    this.select(types[(i + 1) % types.length]); // apertar de novo troca o tipo
  }

  cycle(step: number) {
    const order = [...this.guns, ...this.grenadeTypes()];
    const base = this.pending ?? this.current;
    const i = Math.max(0, order.indexOf(base));
    this.select(order[(i + step + order.length) % order.length]);
  }

  quickSwitch() { this.select(this.previous); }

  /** troca sem animação (reaparecer, acabou a granada) */
  private swapNow(id: string) {
    this.model.group.visible = false;
    if (id !== this.current) this.previous = this.current;
    this.current = id; this.pending = null;
    this.model.group.visible = true;
    this.attachFlash();
    this.throwStage = 0;
    const prog = this.state.reloadProgress;
    // voltou para uma arma no meio da recarga: não repete os sons que já passaram
    this.reloadStage = this.state.reloading ? this.marks().filter((m) => prog >= m).length : 0;
  }

  private fire() {
    const def = this.def, m = this.model, cam = this.d.camera;
    this.shotsFired++;
    this.kick = 1; this.slideKick = 1;
    this.flashLife = def.cls === 'shotgun' ? 0.07 : 0.045;
    this.flash.material.rotation = Math.random() * Math.PI;
    this.flashScale = 0.8 + Math.random() * 0.45;
    this.kickRoll = (Math.random() < 0.5 ? -1 : 1) * (0.008 + Math.random() * 0.01); // ×4 ao aplicar: giro de ~2–4°
    const aimK = 1 - this.aimT * 0.35; // mirando, o coice pesa menos
    this.recoil.kick(def.kickPitch * aimK, def.kickYaw * aimK, def.shake);
    this.d.sfx.shot(shotSound(def));
    this.onShot(def);
    if (def.scoped && def.fireInterval > 1) this.boltT = def.fireInterval * 0.85; // ferrolho: sai da luneta

    cam.getWorldQuaternion(this.quat);
    cam.getWorldPosition(this.origin);
    const base = THREE.MathUtils.lerp(def.spread, def.aimSpread, this.scoped ? 1 : this.aimT);
    const spread = base + Math.min(1, this.moveSpeed / 7) * def.moveSpread;
    let impactSound = false;
    for (let p = 0; p < def.pellets; p++) {
      // abertura em disco (uniforme), não em quadrado
      const r = spread * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      this.dir.set(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyQuaternion(this.quat);
      const hit = this.d.physics.raycast(this.origin, this.dir, def.range);
      // alvo na frente da parede? (a parede protege quem está atrás dela)
      const t = this.d.targets?.(this.ray.set(this.origin, this.dir), hit ? hit.distance : def.range);
      if (t) {
        const killed = t.apply(zoneDamage(def.id, t.zone), this.origin);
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

    // fumaça na boca do cano e cápsula para a direita (com luneta: o modelo está escondido)
    const fwd = this.dir.set(0, 0, -1).applyQuaternion(this.quat).clone();
    const muzzle = this.scoped ? this.origin.clone().addScaledVector(fwd, 0.8).setY(this.origin.y - 0.1) : this.toWorld(m.muzzle);
    this.d.effects.muzzle(muzzle, fwd, !def.suppressed && def.cls !== 'pistol' && def.cls !== 'smg');
    // o clarão ilumina o ambiente (luz de efeito do mundo, dividida com explosões)
    if (!def.suppressed) this.d.effects.flash(muzzle, def.cls === 'shotgun' || def.cls === 'sniper' ? 14 : 8, 0.06, 7, 0xffa850);
    const ej = this.scoped ? muzzle : this.toWorld(m.ejector);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    const vel = this.right.clone().multiplyScalar(2.2 + Math.random()).add(this.v.set(0, 1.8 + Math.random(), 0)).addScaledVector(fwd, 0.4);
    this.d.effects.shell(ej, vel, SHELL_COLOR(def));
  }

  private marks() { return this.def.cls === 'shotgun' ? [0.2, 0.45, 0.7, 0.9] : [0.15, 0.6, 0.85]; }

  /**
   * Ponto do modelo da arma -> ponto no mundo que aparece no mesmo lugar da tela.
   * A arma usa outra câmera (outro campo de visão), então converte pela tela:
   * mesma posição na tela e mesma distância da câmera.
   */
  private toWorld(local: THREE.Vector3) {
    const m = this.model, vc = this.d.viewCamera, cam = this.d.camera;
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
    if (this.isGrenade || !s.reloading) { this.reloadStage = 0; return; }
    const p = s.reloadProgress;
    const marks = this.marks();
    while (this.reloadStage < marks.length && p >= marks[this.reloadStage]) {
      const last = this.reloadStage === marks.length - 1;
      this.d.sfx.reload(this.def.cls === 'shotgun' ? (last ? 'bolt' : 'in') : (['out', 'in', 'bolt'] as const)[this.reloadStage]);
      this.reloadStage++;
    }
  }

  /** animação e lançamento da granada */
  private updateGrenade(dt: number) {
    if (this.throwStage !== 2) return;
    const before = this.throwT;
    this.throwT += dt;
    if (before < RELEASE_AT && this.throwT >= RELEASE_AT) {
      const g = GRENADES[this.current];
      const cam = this.d.camera;
      cam.getWorldQuaternion(this.quat);
      cam.getWorldPosition(this.origin);
      const dir = this.dir.set(0, 0, -1).applyQuaternion(this.quat).clone();
      const from = this.origin.clone().addScaledVector(dir, 0.3).add(this.right.set(0.12, -0.08, 0).applyQuaternion(this.quat));
      const i = this.grenades.indexOf(this.current);
      if (i >= 0) this.grenades.splice(i, 1);
      this.onThrow(g, from, dir, this.throwSoft);
    }
    if (this.throwT >= THROW_TIME) {
      this.throwStage = 0;
      // ainda tem desse tipo: pega outra; senão outro tipo; senão volta para a arma de fogo
      const next = this.grenades.includes(this.current) ? this.current : this.grenadeTypes()[0] ?? this.lastGun;
      if (next === this.current) { this.lower = 1; return; } // nova granada sobe da parte de baixo da tela
      this.swapNow(next);
      this.lower = 1;
    }
  }

  update(dt: number, moveSpeed: number, look: { dx: number; dy: number }) {
    this.moveSpeed = moveSpeed;
    // troca: abaixa a arma atual, troca o modelo, levanta a nova
    if (this.pending) {
      this.lower = Math.min(1, this.lower + dt / (SWAP_TIME / 2));
      if (this.lower >= 1) this.swapNow(this.pending);
    } else this.lower = Math.max(0, this.lower - dt / (SWAP_TIME / 2));

    const s = this.state;
    const ready = !this.pending && this.lower < 0.3;
    if (this.isGrenade) {
      this.updateGrenade(dt);
      this.aimT = Math.max(0, this.aimT - dt / AIM_TIME);
    } else {
      s.trigger = this.trigger && ready;
      if (ready && this.trigger && s.ammo === 0 && !s.reloading && !this.dryLatch) {
        this.dryLatch = true;
        if (s.reserve === 0) this.d.sfx.dryFire();
      }
      const shots = s.update(dt);
      for (let i = 0; i < shots; i++) this.fire();
      this.reloadSounds();
      this.boltT = Math.max(0, this.boltT - dt);
      const wantAim = this.aimHeld && ready && !s.reloading && this.boltT <= 0;
      this.aimT = THREE.MathUtils.clamp(this.aimT + (wantAim ? dt : -dt) / AIM_TIME, 0, 1);
    }

    const def = this.def, heavy = !this.isGrenade && HEAVY(def);
    this.recoil.update(dt);
    this.kick = Math.max(0, this.kick - dt * (heavy ? 5 : 9));
    this.slideKick = Math.max(0, this.slideKick - dt * (this.model.action === 'pump' ? 2.2 : heavy ? 1.6 : 14));
    this.flashLife -= dt;
    const fl = this.flashLife > 0 && !this.scoped;
    this.flash.visible = fl;
    // pico no primeiro quadro, some nos seguintes
    if (fl) this.flash.scale.setScalar(this.flashBase * this.flashScale * (0.6 + 0.4 * Math.min(1, this.flashLife / 0.03)));
    this.flashLight.intensity = fl && !def.suppressed ? (def.cls === 'shotgun' ? 6 : 3.5) : 0;

    const m = this.model;
    m.group.visible = !this.scoped;
    const t = performance.now() / 1000;
    const r = s.reloading ? Math.sin(s.reloadProgress * Math.PI) : 0;
    const a = this.aimT * this.aimT * (3 - 2 * this.aimT);
    const sway = Math.min(1, moveSpeed / 7) * (1 - a * 0.9);
    const low = this.lower * this.lower;
    // mirando: a arma vem para o centro e encosta no rosto, com a mira na
    // linha do olho e bem perto (a janela da holográfica ocupa boa parte da
    // tela, o corpo da arma aparece embaixo). Luneta mantém o jeito antigo:
    // ela some e entra a imagem da luneta.
    const sc = m.group.scale.x;
    const restX = THREE.MathUtils.lerp(m.rest.x, -m.sight.x * sc, a);
    const restY = THREE.MathUtils.lerp(m.rest.y, -m.sight.y * sc, a);
    const aimZ = this.def.scoped ? m.rest.z - 0.12 : -m.aimDist - m.sight.z * sc;
    const restZ = THREE.MathUtils.lerp(m.rest.z, aimZ, a);
    // granada: pino tirado = mão recua; lançando = vai para a frente e some da tela
    let gz = 0, gy = 0, gx = 0, grx = 0;
    if (this.isGrenade && this.throwStage === 1) { gz = 0.06; gy = this.throwSoft ? -0.05 : 0.04; grx = this.throwSoft ? -0.3 : 0.5; }
    if (this.isGrenade && this.throwStage === 2) {
      const p = Math.min(1, this.throwT / RELEASE_AT);
      gz = 0.06 - p * 0.4; gy = (this.throwSoft ? -0.05 : 0.04) + (this.throwSoft ? -0.1 : 0.12) * p; gx = -p * 0.08; grx = 0.5 - p * 1.4;
      if (this.throwT >= RELEASE_AT) gy -= 0.6; // já saiu da mão
    }
    m.group.position.set(
      // perto do olho qualquer deslocamento aparece muito: mirando, o balanço quase some
      restX + gx + Math.sin(t * 9) * 0.008 * sway - THREE.MathUtils.clamp(look.dx * 0.00005, -0.02, 0.02) * (1 - a * 0.9),
      restY + gy + Math.abs(Math.cos(t * 9)) * 0.008 * sway - r * 0.12 - low * 0.25 + THREE.MathUtils.clamp(look.dy * 0.00004, -0.02, 0.02) * (1 - a * 0.9),
      restZ + gz + this.kick * m.kickBack * (1 - a * 0.7),
    );
    // coice: sobe ~2.6° (escopeta/precisão ~7°), gira um pouco e volta em ~100 ms
    const k = this.kick * this.kick * (3 - 2 * this.kick); // suaviza a volta
    m.group.rotation.set(grx + k * (heavy ? 0.12 : 0.045) * (1 - a * 0.5) - r * 0.5 - low * 0.6, 0, r * 0.4 + k * this.kickRoll * 4 * (1 - a));
    // bomba corre para trás e volta; ferrolho da pistola recua rápido; ferrolho de fuzil anda pouco
    const phase = 1 - this.slideKick; // 0 no tiro, 1 quando terminou
    const pump = THREE.MathUtils.clamp((phase - 0.5) / 0.5, 0, 1);
    if (m.action === 'pump') m.slide.position.z = this.slideKick > 0 ? Math.sin(pump * Math.PI) * 0.09 : 0;
    else if (m.action === 'slide') m.slide.position.z = this.slideKick * 0.05;
    else if (m.action === 'bolt') m.slide.position.z = heavy && def.fireInterval > 1 ? (this.slideKick > 0 ? Math.sin(pump * Math.PI) * 0.07 : 0) : this.slideKick * 0.03;
    // granada: a argola do pino sai quando puxa
    else m.slide.visible = this.throwStage === 0;
    if (m.mag) m.mag.position.y = s.reloading && s.reloadProgress > 0.15 && s.reloadProgress < 0.6 ? -0.3 : 0;
  }
}
