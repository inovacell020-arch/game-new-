import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import type { Settings } from '../core/settings';
import { DynamicResolution } from '../core/dynamicResolution';

// Tudo que é "como a cena aparece": renderizador, céu, sol com sombra,
// luz do céu (IBL) e pós-processamento.
//
// Otimizações (medidas, ver README):
// - Céu: o shader do céu (com nuvens) é caro por pixel. Ele é desenhado UMA
//   vez num cubemap e a cena usa esse cubemap como fundo.
// - Sombra do sol: mapa pequeno e estático, então uma sombra cobre tudo e só
//   é refeita quando o sol muda (shadowMap.autoUpdate = false).
// - Sem pós-processamento nos presets Baixo/Médio: desenha direto na tela com
//   MSAA do hardware (barato). O "composer" só liga com bloom ou AO.
// - Resolução automática: baixa a resolução quando o quadro passa do alvo.

/** metade do tamanho do mapa em metros */
const MAP_HALF = 41;
/**
 * O céu físico do three.js sai muito mais claro que o resto da cena, o que
 * estoura o bloom e obriga exposição baixa. Escalamos o céu para a mesma
 * faixa de luz do sol: exposição ~1 e bloom só nas luzes de verdade.
 */
const SKY_GAIN = 0.12;

function dimSky(sky: Sky, gain: number) {
  const m = sky.material;
  m.uniforms.skyGain = { value: gain };
  m.fragmentShader = 'uniform float skyGain;\n' + m.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * skyGain, 1.0 );');
  if (!m.fragmentShader.includes('texColor * skyGain')) console.warn('Sky: não foi possível ajustar o brilho do céu');
  m.needsUpdate = true;
}

export class Graphics {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(78, 1, 0.05, 400);
  readonly dynRes = new DynamicResolution();
  private sky = new Sky();
  private skyScene = new THREE.Scene();
  private skyCube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
  private cubeCam = new THREE.CubeCamera(0.1, 100, this.skyCube);
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private composer: EffectComposer;
  private gtao: GTAOPass;
  private bloom: UnrealBloomPass;
  private smaa: SMAAPass;
  private fog = new THREE.Fog(0xc8d2da, 90, 380);
  private size = { width: 1, height: 1, dpr: 1 };
  /** o composer só é redimensionado quando está em uso */
  private composerKey = '';

  constructor(container: HTMLElement, private settings: Settings) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false }));
    // ACES: mais contraste e saturação, visual de FPS competitivo
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.info.autoReset = false;
    container.appendChild(r.domElement);

    this.scene.add(this.camera);
    dimSky(this.sky, SKY_GAIN);
    this.sky.scale.setScalar(10);
    this.skyScene.add(this.sky, this.cubeCam);
    this.scene.background = this.skyCube.texture;
    this.pmrem = new THREE.PMREMGenerator(r);

    const sh = this.sun.shadow, half = MAP_HALF + 4;
    this.sun.castShadow = true;
    sh.camera.left = -half; sh.camera.right = half; sh.camera.top = half; sh.camera.bottom = -half;
    sh.camera.near = 1; sh.camera.far = 200;
    sh.bias = -0.0004; sh.normalBias = 0.04; sh.radius = 2;
    sh.mapSize.set(settings.shadowRes, settings.shadowRes);
    this.scene.add(this.sun, this.sun.target);

    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, 1, 1);
    this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.2, samples: 8 });
    this.gtao.blendIntensity = 0.9;
    this.composer.addPass(this.gtao);
    // limiar alto: só as luzes (lâmpadas, clarão do tiro) brilham, não o céu
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.25, 4.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);
  }

  private get usePost() { return this.settings.ao || this.settings.bloom; }

  /** Atualiza céu, cor/direção do sol e neblina. regenEnv refaz a luz do céu (mais caro). */
  updateSun(regenEnv = true) {
    const s = this.settings;
    const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - s.sunElevation), THREE.MathUtils.degToRad(s.sunAzimuth));
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3.5; u.rayleigh.value = 1.2; u.mieCoefficient.value = 0.003; u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.35; u.cloudDensity.value = 0.5;
    u.sunPosition.value.copy(sun);
    this.cubeCam.update(this.renderer, this.skyScene); // fundo: 6 desenhos do céu, só agora

    this.sun.position.copy(sun).multiplyScalar(100);
    this.sun.target.position.set(0, 0, 0);
    this.sun.updateMatrixWorld(); this.sun.target.updateMatrixWorld();
    this.renderer.shadowMap.needsUpdate = true;
    const day = THREE.MathUtils.clamp(s.sunElevation / 40, 0, 1);
    this.sun.color.copy(new THREE.Color(0xff9150).lerp(new THREE.Color(0xfff4e6), day));
    this.sun.intensity = 1.4 + day * 2.4;
    this.fog.color.set(0xb9a48a).lerp(new THREE.Color(0xcfd9e2), day);
    if (regenEnv) {
      this.envRT?.dispose();
      this.envRT = this.pmrem.fromScene(this.skyScene, 0.02);
      this.scene.environment = this.envRT.texture;
    }
    this.scene.environmentIntensity = s.envIntensity;
  }

  setShadowRes(size: number) {
    const sh = this.sun.shadow;
    if (sh.mapSize.x === size && sh.map) return;
    sh.mapSize.set(size, size);
    sh.map?.dispose();
    (sh as unknown as { map: THREE.WebGLRenderTarget | null }).map = null;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Aplica as configurações atuais (efeitos, sombras, exposição, resolução). */
  apply() {
    const s = this.settings;
    if (this.sun.castShadow !== s.shadows) {
      this.sun.castShadow = s.shadows;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.gtao.enabled = s.ao; this.bloom.enabled = s.bloom; this.smaa.enabled = s.smaa;
    this.scene.fog = s.fog ? this.fog : null;
    this.renderer.toneMappingExposure = s.exposure;
    this.scene.environmentIntensity = s.envIntensity;
    if (!s.autoRes) this.dynRes.reset();
    return this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    const dpr = Math.max(0.5, Math.min(devicePixelRatio, this.settings.maxDpr) * (this.settings.autoRes ? this.dynRes.scale : 1));
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.fov = this.settings.fov; this.camera.updateProjectionMatrix();
    this.size = { width: Math.round(w * dpr), height: Math.round(h * dpr), dpr };
    return this.size;
  }

  /** Desenha e, se ligado, ajusta a resolução pelo tempo do quadro. Retorna true se a resolução mudou. */
  render(dt: number, frameMs: number) {
    this.renderer.info.reset();
    if (this.usePost) {
      const key = `${innerWidth}x${innerHeight}@${this.size.dpr}`;
      if (key !== this.composerKey) {
        this.composer.setPixelRatio(this.size.dpr); this.composer.setSize(innerWidth, innerHeight);
        this.composerKey = key;
      }
      this.composer.render(dt);
    }
    else this.renderer.render(this.scene, this.camera);
    if (this.settings.autoRes && this.dynRes.push(frameMs)) { this.resize(); return true; }
    return false;
  }

  get resolution() { return this.size; }
  get info() { return this.renderer.info; }
}
