// Personagem 3D no centro do lobby. Modelo feito de formas simples (original,
// provisório até termos personagens modelados). Leve de propósito:
// sem mapa de sombras (só uma sombra de contato), DPR limitado e o desenho
// para quando a aba está escondida ou um painel cobre a tela.

import * as THREE from 'three';
import type { CatalogEntry } from '../core/catalog';
import type { Character } from './data';
import { Rig } from './rig';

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


export class CharacterPreview {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  private readonly root = new THREE.Group(); // gira (arrastar)
  private readonly rig = new Rig();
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


    this.buildLights();
    this.ring = this.buildStage();
    this.root.add(this.rig.body);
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

  setCharacter(c: Character): void {
    this.rig.setCharacter(c);
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(c.colors.accent);
    this.yawVel += 4; // pequeno giro de "troca"
  }

  /** Arma principal equipada (mesmo modelo 3D do jogo). */
  setWeapon(e: CatalogEntry): void { this.rig.setWeapon(e); }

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
    this.rig.animate(dt, t);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.15 * Math.sin(t * 2);
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObs.disconnect();
    this.timer.disconnect();
    for (const d of this.disposables) d.dispose();
    this.rig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
