import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildGun, MODEL_IDS } from '../game/gunModels';

// Página de conferência (só no modo de desenvolvimento): todas as armas lado a lado.
// ?id=rifle mostra uma só, de perto.
const one = new URLSearchParams(location.search).get('id');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2d31);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;
const sun = new THREE.DirectionalLight(0xffe2c0, 2.2); sun.position.set(2, 3, 1.5); scene.add(sun);
const ids = one ? [one] : MODEL_IDS;
const cols = one ? 1 : 4, cellW = 1.25, cellH = 0.5;
ids.forEach((id, i) => {
  const m = buildGun(id);
  m.group.scale.setScalar(1);
  if (id.startsWith('gren')) m.group.scale.setScalar(3);
  else if (id.startsWith('pistol')) m.group.scale.setScalar(2);
  m.group.rotation.y = -Math.PI / 2; // cano para a direita
  m.group.position.set((i % cols - (cols - 1) / 2) * cellW, -Math.floor(i / cols) * cellH, 0);
  scene.add(m.group);
});
const rows = Math.ceil(ids.length / cols);
const cam = new THREE.PerspectiveCamera(one ? 30 : 32, innerWidth / innerHeight, 0.01, 50);
cam.position.set(one ? 0.3 : 0, one ? 0.15 : -(rows - 1) * cellH / 2 + 0.3, one ? 1.6 : 5.6);
cam.lookAt(0, one ? 0 : -(rows - 1) * cellH / 2, 0);
renderer.setAnimationLoop(() => renderer.render(scene, cam));
Object.assign(window, { __ready: true });

// ?thumbs=1: gera a foto de cada arma (fundo transparente, vista de lado um pouco de 3/4)
// para o Armazém. Resultado em window.__thumbs (id -> PNG em data URL).
if (new URLSearchParams(location.search).get('thumbs') === '1') {
  renderer.setAnimationLoop(null);
  const W = 640, H = 250;
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.setSize(W, H); r.toneMapping = THREE.AgXToneMapping; r.toneMappingExposure = 1.3; r.setClearColor(0x000000, 0);
  const s = new THREE.Scene();
  s.environment = scene.environment; s.environmentIntensity = 0.9;
  const key = new THREE.DirectionalLight(0xfff1dc, 2.6); key.position.set(1, 2.5, 2); s.add(key);
  const rim = new THREE.DirectionalLight(0xbcd4ff, 1.4); rim.position.set(-2, 1, -2); s.add(rim);
  const out: Record<string, string> = {};
  for (const id of MODEL_IDS) {
    const m = buildGun(id);
    m.group.scale.setScalar(1);
    const holder = new THREE.Group();
    holder.add(m.group);
    // cano para a direita, girado um pouco para mostrar volume
    holder.rotation.set(id.startsWith('gren') ? 0.15 : 0.08, -Math.PI / 2 + 0.32, 0);
    s.add(holder);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const pad = 1.08, aspect = W / H;
    const halfH = Math.max(size.y, size.x / aspect) * pad / 2;
    const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.01, 10);
    cam.position.set(c.x, c.y, c.z + 3); cam.lookAt(c);
    r.render(s, cam);
    out[id] = r.domElement.toDataURL('image/png');
    s.remove(holder); m.dispose();
  }
  Object.assign(window, { __thumbs: out });
}
