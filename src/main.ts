import * as THREE from 'three';
import GUI from 'lil-gui';
import { Graphics } from './render/graphics';
import { buildLevel } from './world/level';
import { addSigns } from './world/signs';
import { PhysicsWorld } from './core/physics';
import { PLAYER } from './core/player';
import { WeaponView } from './game/weaponView';
import { applyPreset, CUSTOM, loadSettings, matchPreset, PRESETS, RANGES, SHADOW_RES, type PresetName, type Settings } from './core/settings';

const $ = (id: string) => document.getElementById(id)!;
const STORAGE_KEY = 'sfbr-graficos-v2'; // v2: novos padrões de desempenho

function readStorage() { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } }
function save(s: Settings) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* opcional */ } }

// Deixa o "Carregando…" aparecer antes de gerar as texturas
await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

const settings = loadSettings(readStorage());
const gfx = new Graphics($('app'), settings);
const level = buildLevel();
gfx.scene.add(level.root);
level.colliders.push(...(await addSigns(level.root)));
const physics = new PhysicsWorld(level.colliders, level.spawns[0].clone());
const weapon = new WeaponView(gfx.camera, gfx.scene, physics, level.approxColliders);
gfx.setShadowRes(settings.shadowRes);
gfx.updateSun();
const showSize = () => { const r = gfx.resolution; $('res').textContent = `${r.width}×${r.height}`; };
const showRes = () => { gfx.apply(); showSize(); };
showRes();
addEventListener('resize', showRes);

// ---------- Painel gráfico
const gui = new GUI({ title: 'Gráficos', container: $('gui') });
const refresh = () => gui.controllersRecursive().forEach((c) => c.updateDisplay());
const changed = (shadowRes = false) => {
  if (shadowRes) gfx.setShadowRes(settings.shadowRes);
  settings.preset = matchPreset(settings);
  presetCtrl.updateDisplay();
  showRes(); save(settings);
};
const range = (k: keyof Settings) => RANGES[k]!;
const presetCtrl = gui.add(settings, 'preset', [...Object.keys(PRESETS), CUSTOM]).name('Qualidade').onChange((p: PresetName | typeof CUSTOM) => {
  if (p === CUSTOM) return;
  Object.assign(settings, applyPreset(settings, p)); refresh(); changed(true);
});
const fx = gui.addFolder('Efeitos');
fx.add(settings, 'shadows').name('Sombras').onChange(() => changed());
fx.add(settings, 'shadowRes', [...SHADOW_RES]).name('Resolução da sombra').onChange(() => changed(true));
fx.add(settings, 'ao').name('Oclusão de ambiente').onChange(() => changed());
fx.add(settings, 'bloom').name('Brilho (bloom)').onChange(() => changed());
// sem bloom/AO o jogo desenha direto com MSAA (sempre ligado); o SMAA só vale junto com os efeitos
fx.add(settings, 'smaa').name('Anti-serrilhado extra (com efeitos)').onChange(() => changed());
fx.add(settings, 'fog').name('Neblina').onChange(() => changed());
fx.add(settings, 'maxDpr', ...range('maxDpr'), 0.25).name('Escala de resolução').onChange(() => changed());
fx.add(settings, 'autoRes').name('Resolução automática').onChange(() => changed());
const lt = gui.addFolder('Luz');
lt.add(settings, 'sunElevation', ...range('sunElevation'), 1).name('Altura do sol').onChange(() => gfx.updateSun(false)).onFinishChange(() => { gfx.updateSun(); save(settings); });
lt.add(settings, 'sunAzimuth', ...range('sunAzimuth'), 1).name('Direção do sol').onChange(() => gfx.updateSun(false)).onFinishChange(() => { gfx.updateSun(); save(settings); });
lt.add(settings, 'exposure', ...range('exposure'), 0.05).name('Exposição').onChange(() => changed());
lt.add(settings, 'envIntensity', ...range('envIntensity'), 0.05).name('Luz do céu').onChange(() => changed());
const ct = gui.addFolder('Controles');
ct.add(settings, 'fov', ...range('fov'), 1).name('Campo de visão').onChange(() => changed());
ct.add(settings, 'sensitivity', ...range('sensitivity'), 0.0001).name('Sensibilidade').onFinishChange(() => save(settings));
ct.close();

// ---------- Jogador e entrada
let yaw = 0, pitch = 0;
const keys = new Set<string>();
let locked = false, dragMode = false, dragging = false;
let look = { dx: 0, dy: 0 };
const canvas = gfx.renderer.domElement;
const menu = $('menu');
const play = $('play') as HTMLButtonElement;

function setPlaying(on: boolean) {
  menu.hidden = on;
  document.body.classList.toggle('playing', on);
  if (!on) { keys.clear(); weapon.setTrigger(false); }
}
let unlockedAt = -Infinity;
function enterDragMode() {
  dragMode = true; setPlaying(true);
  $('hint').textContent = 'Sem trava do mouse: arraste para mirar, F atira, Esc pausa.';
}
/** Logo depois de sair da trava (Esc), o Chrome recusa uma nova trava por ~1 s. */
function lockFailed() {
  if (performance.now() - unlockedAt < 1500) $('hint').textContent = 'Espere um instante e clique em Jogar de novo.';
  else enterDragMode();
}
play.addEventListener('click', async () => {
  $('hint').textContent = '';
  if (!('requestPointerLock' in canvas)) { enterDragMode(); return; }
  try { await canvas.requestPointerLock(); } catch { lockFailed(); }
});
// navegadores em que requestPointerLock não devolve promessa avisam por evento
document.addEventListener('pointerlockerror', lockFailed);
document.addEventListener('pointerlockchange', () => {
  const was = locked;
  locked = document.pointerLockElement === canvas;
  if (was && !locked) unlockedAt = performance.now();
  setPlaying(locked || dragMode);
});
canvas.addEventListener('mousedown', (e) => {
  if (locked && e.button === 0) weapon.setTrigger(true);
  if (dragMode) dragging = true;
});
addEventListener('mouseup', (e) => { if (e.button === 0) weapon.setTrigger(false); dragging = false; });
addEventListener('mousemove', (e) => {
  if (!locked && !dragging) return;
  yaw -= e.movementX * settings.sensitivity;
  pitch = THREE.MathUtils.clamp(pitch - e.movementY * settings.sensitivity, -1.5, 1.5);
  look.dx += e.movementX; look.dy += e.movementY;
});
addEventListener('keydown', (e) => {
  if (e.code === 'KeyG') $('gui').classList.toggle('hidden');
  if (!locked && !dragMode) return;
  keys.add(e.code);
  if (e.code === 'KeyR') weapon.reload();
  if (e.code === 'KeyF' && dragMode) weapon.setTrigger(true);
  if (e.code === 'Escape' && dragMode) { dragMode = false; setPlaying(false); }
  if (['Space', 'KeyC'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys.delete(e.code); if (e.code === 'KeyF') weapon.setTrigger(false); });
addEventListener('blur', () => { keys.clear(); weapon.setTrigger(false); });

weapon.onShot = () => { pitch = Math.min(1.5, pitch + 0.006); yaw += (Math.random() - 0.5) * 0.004; };

// ---------- HUD
let hudAmmo = -1, hudReserve = -1, hudReload = false;
function updateHud() {
  const s = weapon.state;
  if (s.ammo !== hudAmmo) $('ammo').textContent = String((hudAmmo = s.ammo));
  if (s.reserve !== hudReserve) $('reserve').textContent = String((hudReserve = s.reserve));
  if (s.reloading !== hudReload) $('reload').hidden = !(hudReload = s.reloading);
}

// ---------- Loop
const timer = new THREE.Timer();
timer.connect(document);
let frames = 0, acc = 0, worst = 0, bob = 0;
const feet = new THREE.Vector3();
gfx.renderer.setAnimationLoop((now) => {
  timer.update(now);
  const rawDt = timer.getDelta();
  const dt = Math.min(rawDt, 0.1); // física/arma nunca recebem um salto enorme
  const playing = locked || dragMode;
  const k = (c: string) => (playing && keys.has(c) ? 1 : 0);
  physics.player.setInput({
    forward: k('KeyW') - k('KeyS'), right: k('KeyD') - k('KeyA'),
    // agachar só no C: Ctrl+W fecharia a aba do navegador
    jump: !!k('Space'), crouch: !!k('KeyC'), sprint: !!k('ShiftLeft'), yaw,
  });
  physics.update(dt);

  const p = physics.player;
  if (p.grounded && p.speed > 0.5) bob += dt * p.speed * 1.9;
  const b = Math.sin(bob) * 0.03 * Math.min(1, p.speed / PLAYER.run);
  physics.renderFeet(feet);
  gfx.camera.position.set(feet.x, feet.y + p.height - PLAYER.eye + b, feet.z);
  gfx.camera.rotation.set(pitch, yaw, 0, 'YXZ');

  weapon.update(dt, p.speed, look);
  look = { dx: 0, dy: 0 };
  updateHud();
  if (gfx.render(dt, rawDt * 1000)) showSize();

  frames++; acc += rawDt; worst = Math.max(worst, rawDt); // estatística usa o tempo real
  if (acc >= 0.5) {
    $('fps').textContent = String(Math.round(frames / acc));
    $('ms').textContent = ((1000 * acc) / frames).toFixed(1);
    $('worst').textContent = (worst * 1000).toFixed(0);
    $('calls').textContent = String(gfx.info.render.calls);
    $('tris').textContent = `${Math.round(gfx.info.render.triangles / 1000)} mil`;
    frames = 0; acc = 0; worst = 0;
  }
});

play.disabled = false;
play.textContent = 'Jogar';

// Gancho para testes automáticos (Playwright) e depuração
Object.assign(window, { __sfbr: { physics, weapon, settings, gfx, keys, setLook: (y: number, p: number) => { yaw = y; pitch = p; } } });
