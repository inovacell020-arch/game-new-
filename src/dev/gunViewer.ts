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
