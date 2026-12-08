import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Settings } from '../core/settings';
import type { MapSky } from '../world/level';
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

/** desfoque em disco (12 amostras) para o mundo durante a recarga */
/** valores da cor de filme do mapa (ver setGrade) */
export interface Grade { saturate: number; contrast: number; brightness: number; tint: string; tintOpacity: number; vignette: number }

const TONE_STUB = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const TONE_ORIGINAL = THREE.ShaderChunk.tonemapping_pars_fragment;
const f = (n: number) => n.toFixed(4);

/**
 * Cor de filme dentro do próprio "tone mapping" de cada material: ACES e depois
 * saturação, contraste, brilho e a tinta "soft-light" (em sRGB, como o CSS fazia).
 * Custo quase zero: são poucas contas no fim de cada pixel, sem passada extra.
 * Antes era filtro de CSS + camadas com mistura por cima do canvas (~60% do quadro).
 */
function gradeChunk(g: Grade) {
  const t = new THREE.Color(g.tint); // em sRGB (como no CSS)
  t.convertLinearToSRGB();
  return TONE_ORIGINAL.replace(TONE_STUB, /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
  vec3 c = pow( max( ACESFilmicToneMapping( color ), 0.0 ), vec3( 1.0 / 2.2 ) ) * ${f(g.brightness)};
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( vec3( l ), c, ${f(g.saturate)} );
  c = clamp( ( c - 0.5 ) * ${f(g.contrast)} + 0.5, 0.0, 1.0 );
  vec3 b = vec3( ${f(t.r)}, ${f(t.g)}, ${f(t.b)} );
  vec3 soft = mix( 2.0 * c * b + c * c * ( 1.0 - 2.0 * b ), sqrt( c ) * ( 2.0 * b - 1.0 ) + 2.0 * c * ( 1.0 - b ), step( 0.5, b ) );
  return pow( mix( c, soft, ${f(g.tintOpacity)} ), vec3( 2.2 ) );
}`);
}

/**
 * Vinheta: um anel só nas bordas da tela (o meio fica sem nada para desenhar),
 * com a escuridão interpolada pelos vértices. Sem granulado: era uma passada na
 * tela inteira que custava mais que o resto do visual de cinema.
 */
function vignetteRing(segments = 48) {
  const pos: number[] = [], alpha: number[] = [], idx: number[] = [];
  // raios na medida "distância ao centro / distância ao canto": de 0,7 (sem efeito) até o canto.
  // Começa longe do meio: o anel cobre só ~1/3 da tela (cada pixel desenhado custa).
  const rings = [0.7, 0.85, 1.0, 1.42];
  const dark = (r: number) => Math.min(1, Math.max(0, (r - 0.7) / 0.45)) ** 1.2;
  for (const r of rings) for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    // tela em NDC vai de -1 a 1: o canto fica a raiz de 2
    pos.push(Math.cos(a) * r * Math.SQRT2, Math.sin(a) * r * Math.SQRT2, 0);
    alpha.push(dark(r));
  }
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < segments; i++) {
    const a = k * segments + i, b2 = k * segments + ((i + 1) % segments), c = a + segments, d = b2 + segments;
    idx.push(a, c, b2, b2, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('alpha', new THREE.Float32BufferAttribute(alpha, 1));
  g.setIndex(idx);
  return g;
}

const OverlayShader = {
  uniforms: { uVig: { value: 0 } },
  vertexShader: /* glsl */ `attribute float alpha; varying float vA; void main() { vA = alpha; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `uniform float uVig; varying float vA; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, vA * uVig); }`,
};

const BlurShader = {
  uniforms: { tDiffuse: { value: null }, uRadius: { value: new THREE.Vector2() } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec2 uRadius; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 2.3999632; // ângulo de ouro: amostras espalhadas
        float r = sqrt((float(i) + 0.5) / 12.0);
        c += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * r * uRadius);
      }
      gl_FragColor = c / 13.0;
    }`,
};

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
  /**
   * A arma em primeira pessoa é desenhada numa segunda passada, com campo de
   * visão próprio (mais fechado = arma maior e sem distorção) e por cima do
   * mundo (nunca atravessa paredes).
   */
  readonly viewScene = new THREE.Scene();
  readonly viewCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
  private viewSun = new THREE.DirectionalLight(0xffffff, 2);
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
  private blur: ShaderPass;
  /** 0..1: desfoque do mundo na recarga (a arma continua nítida, é desenhada depois) */
  reloadBlur = 0;
  /** vinheta: vai na cena da arma, desenhada por último (uma chamada de render a mais custava caro) */
  private overlay: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private gradeChunkSet = false;
  /** neblina exponencial: o fundo fica "lavado" na cor do mapa (ver setLook) */
  private fog = new THREE.FogExp2(0x5d6f78, 0.011);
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

    // a arma é a estrela da tela: luz própria (de cima e da esquerda) para brilhar mesmo no escuro
    const key = new THREE.DirectionalLight(0xffe2c0, 1.6); key.position.set(-1, 1.2, 0.6);
    const rim = new THREE.DirectionalLight(0x9cc4dc, 1.1); rim.position.set(1.2, 0.3, -1);
    this.viewScene.add(this.viewCamera, this.viewSun, this.viewSun.target, key, rim, new THREE.HemisphereLight(0x8fa6b6, 0x2a2420, 0.9));

    // alvo com MSAA: ligar o desfoque da recarga no Médio não perde o anti-serrilhado
    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, 1, 1);
    this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.2, samples: 8 });
    this.gtao.blendIntensity = 0.9;
    this.composer.addPass(this.gtao);
    this.blur = new ShaderPass(BlurShader);
    this.blur.enabled = false;
    this.composer.addPass(this.blur);
    const viewPass = new RenderPass(this.viewScene, this.viewCamera);
    viewPass.clear = false; viewPass.clearDepth = true;
    this.composer.addPass(viewPass);
    this.overlay = new THREE.Mesh(vignetteRing(), new THREE.ShaderMaterial({ ...OverlayShader, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    this.overlay.frustumCulled = false; this.overlay.visible = false; this.overlay.renderOrder = 1000;
    this.viewScene.add(this.overlay);
    // limiar alto: só as luzes (lâmpadas, clarão do tiro) brilham, não o céu
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.25, 4.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);
  }

  /**
   * Liga (com os valores do mapa) ou desliga a cor de filme. O texto do shader é
   * fixado na 1ª vez: o cache de shaders do three não percebe troca de texto,
   * então um mapa por página (trocar de mapa recarrega a página).
   */
  setGrade(g: Grade | null) {
    if (g && !this.gradeChunkSet) { THREE.ShaderChunk.tonemapping_pars_fragment = gradeChunk(g); this.gradeChunkSet = true; }
    const tm = g ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
    if (this.renderer.toneMapping !== tm) {
      this.renderer.toneMapping = tm;
      // troca de tone mapping: os materiais precisam recompilar
      for (const sc of [this.scene, this.viewScene]) sc.traverse((o) => {
        const m = (o as THREE.Mesh).material; if (!m) return;
        for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
      });
    }
    this.overlay.visible = !!g;
    this.overlay.material.uniforms.uVig.value = g ? Math.min(1, g.vignette * 2) : 0;
  }

  private get usePost() { return this.settings.ao || this.settings.bloom || this.reloadBlur > 0.01; }

  /** céu e sol próprios do mapa (null = sol das configurações) */
  private mapSky: MapSky | null = null;
  private stars: THREE.Points | null = null;

  /** Usa o céu do mapa (hora do dia, sol/lua). Chamar antes de updateSun. */
  setMapSky(sky: MapSky | null) {
    this.mapSky = sky;
    if (sky?.stars && !this.stars) {
      // estrelas: pontos fixos numa esfera, desenhados só no cubemap do céu (custo zero por quadro)
      const n = 1400, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      let seed = 7;
      const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      for (let i = 0; i < n; i++) {
        const y = 0.05 + r() * 0.95, a = r() * Math.PI * 2, k = Math.sqrt(1 - y * y);
        pos.set([Math.cos(a) * k * 40, y * 40, Math.sin(a) * k * 40], i * 3);
        const b = 0.12 + r() ** 4 * 1.1;
        col.set([b * 0.9, b * 0.95, b], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.7, sizeAttenuation: false, vertexColors: true, depthWrite: false, depthTest: false, toneMapped: false }));
      this.stars.renderOrder = 1;
      this.skyScene.add(this.stars);
    }
    if (this.stars) this.stars.visible = !!sky?.stars;
  }

  /** Atualiza céu, cor/direção do sol e neblina. regenEnv refaz a luz do céu (mais caro). */
  updateSun(regenEnv = true) {
    const s = this.settings, ms = this.mapSky;
    const dir = (elev: number, az: number) => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(az));
    const sun = dir(ms ? ms.elevation : s.sunElevation, ms ? ms.azimuth : s.sunAzimuth);
    const u = this.sky.material.uniforms;
    // mie baixo: brilho em volta do sol menor (pedido: menos raios/ofuscamento)
    u.turbidity.value = ms ? ms.turbidity : 3; u.rayleigh.value = ms ? ms.rayleigh : 1.2; u.mieCoefficient.value = 0.0012; u.mieDirectionalG.value = 0.72;
    u.cloudCoverage.value = ms ? ms.clouds : 0.35; u.cloudDensity.value = 0.5;
    u.skyGain.value = ms ? ms.gain : SKY_GAIN;
    u.sunPosition.value.copy(sun);
    this.cubeCam.update(this.renderer, this.skyScene); // fundo: 6 desenhos do céu, só agora

    // luz direcional: o sol do céu ou, no mapa, a luz própria (lua à noite)
    const light = ms ? dir(ms.light.elevation, ms.light.azimuth) : sun;
    this.sun.position.copy(light).multiplyScalar(100);
    this.sun.target.position.set(0, 0, 0);
    this.sun.updateMatrixWorld(); this.sun.target.updateMatrixWorld();
    this.renderer.shadowMap.needsUpdate = true;
    if (ms) { this.sun.color.setHex(ms.light.color); this.sun.intensity = ms.light.intensity; }
    else {
      const day = THREE.MathUtils.clamp(s.sunElevation / 40, 0, 1);
      this.sun.color.copy(new THREE.Color(0xff9150).lerp(new THREE.Color(0xfff4e6), day));
      this.sun.intensity = 1.4 + day * 2.4;
    }
    // luz da arma: mesma cor do sol, vinda de onde o sol está em relação à câmera
    this.viewSun.color.copy(this.sun.color); this.viewSun.intensity = this.sun.intensity * 0.6;
    if (regenEnv) {
      this.envRT?.dispose();
      this.envRT = this.pmrem.fromScene(this.skyScene, 0.02);
      this.scene.environment = this.envRT.texture;
      this.viewScene.environment = this.envRT.texture;
    }
    this.scene.environmentIntensity = s.envIntensity;
    this.viewScene.environmentIntensity = s.envIntensity;
  }

  /** neblina do mapa */
  setFog(color: number, density: number) { this.fog.color.set(color); this.fog.density = density; }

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
    this.viewScene.environmentIntensity = s.envIntensity;
    if (!s.autoRes) this.dynRes.reset();
    const size = this.resize();
    this.sizeComposer(); // já deixa pronto: a 1ª recarga não trava alocando memória
    return size;
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    const dpr = Math.max(0.5, Math.min(devicePixelRatio, this.settings.maxDpr) * (this.settings.autoRes ? this.dynRes.scale : 1));
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.fov = this.settings.fov; this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = w / h; this.viewCamera.updateProjectionMatrix();
    this.size = { width: Math.round(w * dpr), height: Math.round(h * dpr), dpr };
    return this.size;
  }

  /** Desenha e, se ligado, ajusta a resolução pelo tempo do quadro. Retorna true se a resolução mudou. */
  render(dt: number, frameMs: number) {
    this.renderer.info.reset();
    this.syncViewSun();
    this.blur.enabled = this.reloadBlur > 0.01;
    if (this.blur.enabled) {
      const px = 3.5 * this.reloadBlur * this.size.dpr;
      this.blur.uniforms.uRadius.value.set(px / Math.max(1, this.size.width), px / Math.max(1, this.size.height));
    }
    if (this.usePost) {
      this.sizeComposer();
      this.composer.render(dt);
    }
    else {
      const r = this.renderer;
      r.render(this.scene, this.camera);
      r.autoClear = false; r.clearDepth();
      r.render(this.viewScene, this.viewCamera);
      r.autoClear = true;
    }
    if (this.settings.autoRes && this.dynRes.push(frameMs)) { this.resize(); return true; }
    return false;
  }

  private sizeComposer() {
    const key = `${innerWidth}x${innerHeight}@${this.size.dpr}`;
    if (key === this.composerKey) return;
    this.composer.setPixelRatio(this.size.dpr); this.composer.setSize(innerWidth, innerHeight);
    this.composerKey = key;
  }

  /** direção do sol vista pela câmera (para iluminar a arma igual ao mundo) */
  private syncViewSun() {
    const inv = this.camera.quaternion.clone().invert();
    this.viewSun.position.copy(this.sun.position).normalize().applyQuaternion(inv).multiplyScalar(10);
    this.viewSun.target.position.set(0, 0, 0);
  }

  get resolution() { return this.size; }
  get info() { return this.renderer.info; }
}
