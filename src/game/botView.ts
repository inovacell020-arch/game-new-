import * as THREE from 'three';
import type { Bot, HitZone } from '../core/bots';
import { PLAYER } from '../core/player';
import { flashTexture } from '../world/textures';

// Visual original dos bots: soldado de caixas (capacete, colete, braçadeira
// vermelha para identificar o inimigo), fuzil na mão. Pernas balançam ao
// andar, o tronco acompanha a mira, cai para trás ao morrer e afunda no chão.
// Sombra: mancha de contato (a sombra do sol é estática e não acompanharia).

export const soldierMats = () => ({
  uniform: new THREE.MeshStandardMaterial({ color: 0x575c4e, roughness: 0.8 }),
  vest: new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.7 }),
  helmet: new THREE.MeshStandardMaterial({ color: 0x2d3229, roughness: 0.55, metalness: 0.2 }),
  face: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 }),
  visor: new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.15, metalness: 0.8 }),
  band: new THREE.MeshStandardMaterial({ color: 0x6a0f0a, emissive: 0xff2a14, emissiveIntensity: 1.6 }),
  gun: new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.45, metalness: 0.7 }),
  boot: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.8 }),
});

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  me.position.set(x, y, z);
  return me;
}

/** o que o boneco precisa saber de quem ele desenha (bot do treino ou jogador do online) */
export interface Puppet {
  readonly alive: boolean;
  readonly deadFor: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly lastZone: HitZone;
  readonly firedThisFrame: boolean;
  readonly body: { readonly height: number; readonly speed: number; readonly velocity: THREE.Vector3 };
}

export class OneBot {
  readonly root = new THREE.Group();
  private body = new THREE.Group();   // tudo que cai na morte
  private upper = new THREE.Group();  // tronco: gira com a mira (pitch)
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private flash: THREE.Sprite;
  private flashLife = 0;
  private phase = 0;
  // valores suavizados: o boneco nunca pula de uma pose para outra
  private sCrouch = 0;
  private sPitch = 0;
  private sGait = 0;
  private sLean = 0;
  private sYaw: number | null = null;
  private blob: THREE.Mesh;

  constructor(m: ReturnType<typeof soldierMats>, flashMap: THREE.Texture, blobMat: THREE.Material) {
    this.root.add(this.body);
    // pernas (pivô no quadril)
    for (const [leg, x] of [[this.legL, -0.11], [this.legR, 0.11]] as const) {
      leg.position.set(x, 0.86, 0);
      leg.add(box(0.18, 0.5, 0.2, m.uniform, 0, -0.25, 0));
      leg.add(box(0.16, 0.36, 0.18, m.uniform, 0, -0.66, 0));
      leg.add(box(0.18, 0.12, 0.28, m.boot, 0, -0.8, -0.04));
      this.body.add(leg);
    }
    this.body.add(box(0.44, 0.16, 0.26, m.uniform, 0, 0.9, 0)); // quadril
    // tronco (pivô na cintura)
    this.upper.position.set(0, 0.98, 0);
    this.body.add(this.upper);
    const u = this.upper;
    u.add(box(0.46, 0.5, 0.26, m.uniform, 0, 0.25, 0));
    u.add(box(0.5, 0.42, 0.32, m.vest, 0, 0.27, 0));         // colete
    u.add(box(0.12, 0.08, 0.06, m.vest, -0.12, 0.2, -0.18)); // bolsos
    u.add(box(0.12, 0.08, 0.06, m.vest, 0.12, 0.2, -0.18));
    u.add(box(0.1, 0.16, 0.1, m.uniform, 0, 0.56, 0));       // pescoço
    u.add(box(0.22, 0.24, 0.24, m.face, 0, 0.72, 0));        // cabeça (balaclava)
    u.add(box(0.2, 0.06, 0.02, m.visor, 0, 0.74, -0.125));   // óculos
    u.add(box(0.28, 0.13, 0.3, m.helmet, 0, 0.86, 0.01));    // capacete
    u.add(box(0.3, 0.03, 0.34, m.helmet, 0, 0.8, 0.01));     // aba
    // braços segurando o fuzil à frente
    u.add(box(0.13, 0.3, 0.13, m.uniform, 0.3, 0.32, -0.05));
    u.add(box(0.13, 0.3, 0.13, m.uniform, -0.3, 0.32, -0.05));
    u.add(box(0.135, 0.08, 0.135, m.band, 0.3, 0.38, -0.05)); // braçadeira vermelha
    u.add(box(0.12, 0.12, 0.34, m.uniform, 0.24, 0.16, -0.25));
    u.add(box(0.12, 0.12, 0.42, m.uniform, -0.14, 0.2, -0.33));
    // fuzil
    u.add(box(0.06, 0.09, 0.62, m.gun, 0.12, 0.26, -0.45));
    u.add(box(0.025, 0.025, 0.22, m.gun, 0.12, 0.28, -0.86));
    u.add(box(0.05, 0.14, 0.06, m.gun, 0.12, 0.15, -0.4));
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashMap, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.position.set(0.12, 0.28, -1.0); this.flash.scale.setScalar(0.45); this.flash.visible = false;
    u.add(this.flash);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = false; });
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2), blobMat);
    this.blob.position.y = 0.01; this.blob.renderOrder = 1;
    this.root.add(this.blob);
  }

  update(b: Puppet, dt: number, feet: THREE.Vector3) {
    this.root.visible = b.alive || b.deadFor < 7;
    if (!this.root.visible) return;
    this.root.position.copy(feet);
    // o corpo segue o giro da IA com um leve atraso (sem tremidas)
    if (this.sYaw === null || !b.alive) this.sYaw = b.yaw;
    this.sYaw += Math.atan2(Math.sin(b.yaw - this.sYaw), Math.cos(b.yaw - this.sYaw)) * (1 - Math.exp(-dt * 12));
    this.root.rotation.y = this.sYaw;
    if (!b.alive) {
      // cai para trás (de lado se o tiro foi na perna), depois afunda
      const k = Math.min(1, b.deadFor / 0.5), ease = k * k;
      this.body.rotation.set(ease * (b.lastZone === 'leg' ? 0.3 : 1.45), 0, ease * (b.lastZone === 'leg' ? 1.3 : 0.15));
      this.body.position.set(0, -Math.max(0, b.deadFor - 4) * 0.25, ease * 0.25);
      this.upper.rotation.set(0, 0, 0);
      this.flash.visible = false;
      this.sCrouch = 0; this.sGait = 0; this.sLean = 0;
      return;
    }
    const ease = (rate: number) => 1 - Math.exp(-dt * rate);
    // agachado: encolhe as pernas e baixa o tronco (transição de ~0,2 s)
    const crouch = 1 - (b.body.height - PLAYER.crouch) / (PLAYER.stand - PLAYER.crouch);
    this.sCrouch += (crouch - this.sCrouch) * ease(10);
    // passada: amplitude acompanha a velocidade aos poucos; ritmo mais calmo
    const speed = b.body.speed;
    this.sGait += (Math.min(1, speed / 4.5) - this.sGait) * ease(6);
    this.phase += dt * (3.2 + speed * 1.15);
    const swing = Math.sin(this.phase) * this.sGait * 0.5;
    // inclina para o lado em que está andando (peso do corpo), devagar
    const v = b.body.velocity, c = Math.cos(this.sYaw), sn = Math.sin(this.sYaw);
    const side = THREE.MathUtils.clamp((v.x * c - v.z * sn) / 4.6, -1, 1);
    this.sLean += (side - this.sLean) * ease(5);
    // respiração parado + balanço da passada, tronco firme mirando
    const t = performance.now() / 1000;
    const breathe = Math.sin(t * 1.7 + this.phase * 0.01) * 0.012 * (1 - this.sGait);
    const bob = Math.abs(Math.cos(this.phase)) * 0.035 * this.sGait;
    this.body.rotation.set(0.06 * this.sGait, 0, -this.sLean * 0.12);
    this.body.position.set(0, -this.sCrouch * 0.55 + bob + breathe, 0);
    this.legL.rotation.x = this.sCrouch * 0.9 + swing; this.legR.rotation.x = this.sCrouch * 0.9 - swing;
    this.sPitch += (THREE.MathUtils.clamp(b.pitch, -0.6, 0.6) - this.sPitch) * ease(8);
    // o tronco contrabalança a passada (gira um pouco contra as pernas)
    this.upper.rotation.set(this.sPitch - 0.06 * this.sGait, -swing * 0.25, this.sLean * 0.08);
    if (b.firedThisFrame) { this.flashLife = 0.05; this.flash.material.rotation = Math.random() * Math.PI; }
    this.flashLife -= dt;
    this.flash.visible = this.flashLife > 0;
  }
}

export class BotViews {
  readonly root = new THREE.Group();
  private views: OneBot[] = [];
  private feet = new THREE.Vector3();

  private band: THREE.MeshStandardMaterial;

  constructor(bots: readonly Bot[], blobMap: THREE.Texture) {
    const m = soldierMats(), flash = flashTexture();
    this.band = m.band;
    const blobMat = new THREE.MeshBasicMaterial({ color: 0, alphaMap: blobMap, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (let i = 0; i < bots.length; i++) { const v = new OneBot(m, flash, blobMat); this.views.push(v); this.root.add(v.root); }
  }

  /** cor da braçadeira = cor do time dos bots */
  setTeamColor(hex: number) {
    this.band.emissive.setHex(hex);
    this.band.color.setHex(hex).multiplyScalar(0.3);
  }

  update(bots: readonly Bot[], dt: number, alpha: (b: Bot, out: THREE.Vector3) => THREE.Vector3) {
    bots.forEach((b, i) => this.views[i].update(b, dt, alpha(b, this.feet)));
  }
}
