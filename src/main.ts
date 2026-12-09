import * as THREE from 'three';
import GUI from 'lil-gui';
import { Graphics } from './render/graphics';
import { buildLevel } from './world/level';
import { addSigns } from './world/signs';
import { PhysicsWorld } from './core/physics';
import { PLAYER } from './core/player';
import { Arsenal } from './game/arsenal';
import { loadLoadout } from './core/loadout';
import { GrenadeSim, type LiveGrenade } from './core/grenades';
import { GRENADES, SMOKE_TIME, type GrenadeDef } from './core/weapons';
import { buildGun, type GunModel } from './game/gunModels';
import { Effects } from './game/effects';
import { Announcer, KillStreak } from './game/announcer';
import { Sfx } from './game/audio';
import { Destructibles } from './world/destructibles';
import { lampEffects } from './world/lighting';
import { Combat, PLAYER_RESPAWN } from './game/combat';
import { yawTo } from './core/bots';
import { loadProgress, rankInfo, reportLeave, reportMatchEnd, type MatchResult } from './progression';
import { OnlineGame } from './game/online';
import { Minimap } from './game/minimap';
import { NetClient } from './net/client';
import { readLaunch } from './lobby/launch';
import { loadProfile, PROFILE_KEY } from './lobby/profile';
import { isOnlineMode } from './net/protocol';
import type { HitZone } from './core/bots';
import { TEAMS, loadTeam, rivalOf, saveTeam, teamById, type TeamId } from './core/team';
import { accountsApi } from './account/remote';
import { OWNER_KEY } from './account/profileData';
import { applyPreset, CUSTOM, loadSettings, matchPreset, PRESETS, RANGES, SHADOW_RES, type PresetName, type Settings } from './core/settings';

const $ = (id: string) => document.getElementById(id)!;

// Sem conta logada (sessão vencida ou saiu da conta): volta para o lobby, que pede o login.
// O endereço vem da casinha do topo, que já aponta para o lobby certo (também na prévia publicada).
// Se outra aba trocar de conta, a partida para de dar XP (o progresso guardado agora é de outra pessoa).
let accountId: string | null = null;
const ownsData = () => { try { return accountId !== null && localStorage.getItem(OWNER_KEY) === accountId; } catch { return false; } };
const backToLobby = () => location.replace(($('home') as HTMLAnchorElement).href);
// Uma falha de rede passageira (comum pelo link da internet) não pode expulsar ninguém da partida:
// tenta de novo algumas vezes antes de mandar de volta ao lobby.
async function checkAccount(tries = 3): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2000));
    try { accountId = (await (await accountsApi()).current())?.id ?? null; } catch { accountId = null; }
    if (ownsData()) return;
  }
  backToLobby(); // sem login, ou dados de outra conta: o lobby resolve
}
void checkAccount();
const STORAGE_KEY = 'sfbr-graficos-v3'; // v3: Porto ao anoitecer (novos padrões de luz)

function readStorage() { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } }
function save(s: Settings) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* opcional */ } }

// Deixa o "Carregando…" aparecer antes de gerar as texturas
await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

const settings = loadSettings(readStorage());
const gfx = new Graphics($('app'), settings);
// mapa escolhido no lobby (?mapa=); sem parâmetro ou desconhecido = Porto
const level = buildLevel(new URLSearchParams(location.search).get('mapa') ?? 'porto');
gfx.setMapSky(level.sky);
gfx.scene.add(level.root);
gfx.scene.add(lampEffects(level.lamps, level.pools, level.lampColor).group);
gfx.setFog(level.look.fogColor, level.look.fogDensity);
level.colliders.push(...(await addSigns(level.root, level.signs)));
const physics = new PhysicsWorld(level.colliders, level.spawns[0].clone());
const sfx = new Sfx();
// parede entre o som e o ouvido: abafa (um raio por som ouvido)
const earTo = new THREE.Vector3();
sfx.listen(gfx.camera, (from) => {
  earTo.copy(from).sub(gfx.camera.position);
  const len = earTo.length();
  if (len < 0.5) return false;
  const hit = physics.raycast(gfx.camera.position, earTo.divideScalar(len), len);
  return !!hit && hit.distance < len - 0.6;
});
Object.assign(window, { __sfbrSfx: sfx }); // testes automáticos
const effects = new Effects();
gfx.scene.add(effects.root);
const destructibles = new Destructibles(level.colliders, level.props);
gfx.scene.add(destructibles.root);
const playerBox = new THREE.Box3();
destructibles.playerBox = () => {
  const f = physics.player.feet, r = PLAYER.radius;
  return playerBox.set(new THREE.Vector3(f.x - r, f.y, f.z - r), new THREE.Vector3(f.x + r, f.y + physics.player.height, f.z + r));
};
const blastFlash = $('blast');
destructibles.onBreak = (e) => {
  const dist = e.center.distanceTo(gfx.camera.position);
  if (e.kind === 'explosion') {
    effects.explosion(e.center);
    sfx.explosion(dist, e.center);
    // tremor proporcional à distância e clarão na tela inteira
    weapon.recoil.trauma = Math.min(1, weapon.recoil.trauma + Math.max(0, 1.1 - dist / 22));
    const a = Math.max(0.12, 0.5 - dist / 60);
    blastFlash.animate([{ opacity: a }, { opacity: 0 }], { duration: 160, easing: 'ease-out' });
    combat.explosion(e.center);
    return;
  }
  effects.burst(e);
  if (e.kind === 'glass') sfx.impact('glass', dist, e.center);
  else sfx.breakSound(e.kind === 'crate' ? 'wood' : 'barrel', dist, e.center);
};
// tilintar da cápsula ao bater no chão (só as que caem perto)
effects.shells.onBounce = (p) => { if (p.distanceToSquared(gfx.camera.position) < 100) sfx.shell(); };
// ---------- Combate: 2 bots de treino
const ZONE_NAME = { head: 'tiro na cabeça', torso: 'no peito', arm: 'no braço', leg: 'na perna' } as const;
const combat = new Combat({
  physics, colliders: level.colliders, bounds: level.bounds, spawns: level.spawns, surfaces: level.surfaces,
  effects, sfx, camera: gfx.camera,
  ui: {
    damaged(from) {
      // arco vermelho no anel em volta da mira, apontando para quem atirou
      const rel = yawTo(from.clone().sub(gfx.camera.position)) - yaw;
      const arc = document.createElement('div'); arc.className = 'arc';
      arc.style.transform = `rotate(${-rel}rad)`;
      $('dmg').append(arc);
      setTimeout(() => arc.remove(), 1800);
      weapon.recoil.trauma = Math.min(1, weapon.recoil.trauma + 0.25);
    },
    killed(bot, zone) {
      notice(`Eliminado · ${ZONE_NAME[zone]}`, `${bot.name} · volta em ${Combat.respawnSeconds} s`);
      $('kills').textContent = String(combat.kills);
    },
    playerDied() {
      weapon.setTrigger(false);
      $('death').hidden = false;
      $('deaths').textContent = String(combat.deaths);
    },
    playerRespawned() {
      $('death').hidden = true;
      weapon.refill();
      // nasce olhando para o meio do mapa
      yaw = yawTo(new THREE.Vector3().sub(physics.player.feet)); pitch = 0;
    },
  },
});
gfx.scene.add(combat.views.root);
// ---------- Mini mapa (inimigo aparece quando atira)
const minimap = new Minimap(level.bounds, level.colliders, level.sites, level.voids);
$('hud').append(minimap.el);
combat.onEnemyShot = (key, from) => minimap.ping(key, from.x, from.z);
// ---------- Voltar ao lobby (casinha do topo)
// O treino contra bots ainda não tem fim de partida: sair conta como o fim dele e dá
// XP pelo tempo e pelos abates (vitória se abateu mais do que morreu). Quando houver
// partidas de verdade, sair no meio delas passa a usar reportLeave (perde XP).
let trainingSeconds = 0, reported = false;
function finishTraining() {
  if (reported || !combat.enabled || !ownsData() || (trainingSeconds < 10 && combat.kills === 0)) return;
  reported = true;
  const result: MatchResult = combat.kills > combat.deaths ? 'win' : combat.kills === combat.deaths ? 'draw' : 'loss';
  try {
    reportMatchEnd({ result, secondsPlayed: Math.round(trainingSeconds), kills: combat.kills, headshots, shotsFired: weapon.shotsFired, shotsHit });
  } catch { /* sem armazenamento: só volta */ }
}
$('home').addEventListener('click', () => { if (online) leaveOnline(); else finishTraining(); });

// online: sair no meio da partida conta como abandono (perde XP, ver patentes)
let onlineDone = false, onlineSeconds = 0;
function leaveOnline() {
  if (!online || onlineDone) return;
  onlineDone = true;
  if (online.started && !online.over && !online.lost && ownsData()) { try { reportLeave(); } catch { /* sem armazenamento */ } }
  online.quit();
}
addEventListener('pagehide', () => leaveOnline());
function finishOnline(players: number, me: { kills: number; assists: number; headshots: number } | undefined, result: MatchResult) {
  if (onlineDone) return;
  onlineDone = true;
  const place = me ? online!.board.findIndex((b) => b === me) + 1 : players;
  // outra aba trocou de conta: o progresso guardado agora é de outra pessoa
  if (ownsData()) try {
    reportMatchEnd({ result, secondsPlayed: Math.round(onlineSeconds), kills: me?.kills ?? combat.kills, assists: me?.assists ?? 0, headshots: me?.headshots ?? headshots,
      shotsFired: weapon.shotsFired, shotsHit, place: place || players, players });
  } catch { /* sem armazenamento: só volta */ }
  weapon.setTrigger(false);
  document.exitPointerLock?.();
  setTimeout(() => { location.href = './lobby.html'; }, 9000);
}

// ?bots=0 desliga os bots (usado nos testes automáticos de outras partes do jogo)
combat.enabled = new URLSearchParams(location.search).get('bots') !== '0';

// ---------- Partida online (aberta pelo lobby com o servidor ligado: ?online=1)
const launch = readLaunch(location.search);
const online = launch && new URLSearchParams(location.search).get('online') === '1' && isOnlineMode(launch.mode)
  ? new OnlineGame({
    net: new NetClient({ name: loadProfile(readKey(PROFILE_KEY)).name, level: rankInfo(loadProgress().xp).level }),
    roomId: launch.roomId, scene: gfx.scene, camera: gfx.camera, physics, combat, effects, sfx, surfaces: level.surfaces,
    showNade: (id, from, vel) => { const g = GRENADES[id]; if (g) spawnNade(g, from, vel); },
    confirmedHit: (zone, killed, shot) => { countHit(zone, killed, shot); showHitmarker(zone, killed); if (killed) $('kills').textContent = String(combat.kills); },
    notice: (k, t) => notice(k, t),
    enemyShot: (id, from) => minimap.ping(id, from.x, from.z),
    finished: (end, me, result) => finishOnline(end.board.length, me, result),
  })
  : null;
if (online) {
  combat.enabled = false; combat.remote = true;
  minimap.allies = () => online.allies();
  const k = document.querySelector('#menu .kicker');
  if (k) k.textContent = `Online · ${launch!.mode === 'tdm' ? 'Equipe vs Equipe' : 'Todos contra Todos'} · sala ${launch!.roomId}`;
}
function readKey(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
// armas escolhidas no Armazém do lobby
const weapon = new Arsenal({
  camera: gfx.camera, viewCamera: gfx.viewCamera, physics, effects, sfx, destructibles,
  surfaces: level.surfaces, noDecal: level.approxColliders, targets: online ? online.targets : combat.targets,
}, loadLoadout());
let hitTimer = 0, headshots = 0, shotsHit = 0, lastHitShot = -1;
function countHit(zone: HitZone, killed: boolean, shot = weapon.shotsFired) {
  // precisão: conta tiros que acertaram (vários bagos da escopeta = um tiro)
  if (shot !== lastHitShot) { lastHitShot = shot; shotsHit++; }
  if (killed && zone === 'head') headshots++;
}
weapon.onHit = (zone, killed) => {
  // online: quem confirma o acerto é o servidor (online.confirmedHit)
  if (online) return;
  countHit(zone, killed);
  showHitmarker(zone, killed);
};
// locutor de abates (abate duplo, sequência, tiro na cabeça...)
const announcer = new Announcer(document.body, (lv) => sfx.sting(lv));
const streak = new KillStreak();
function showHitmarker(zone: HitZone, killed: boolean) {
  if (killed) { const c = streak.kill(performance.now() / 1000, zone === 'head'); if (c) announcer.show(c); }
  const hm = $('hitmarker');
  hm.className = killed ? 'kill' : zone === 'head' ? 'head' : '';
  hm.animate([{ opacity: 1 }, { opacity: 0 }], { duration: killed ? 450 : 220, easing: 'ease-out' });
  // vários bagos da escopeta no mesmo tiro: um som só
  if (performance.now() - hitTimer > 40 || killed) sfx.hitMarker(killed, zone === 'head');
  hitTimer = performance.now();
};
// ---------- Granadas: voo, quique e estouro
const grenadeSim = new GrenadeSim(level.colliders, level.bounds);
const thrown = new Map<number, GunModel>();
const spareModels = new Map<string, GunModel[]>();
const flashEl = $('flashbang'), veil = $('smoke-veil');
weapon.onThrow = (g, from, dir, soft) => {
  const vel = dir.clone().multiplyScalar(soft ? 6 : 15).add(new THREE.Vector3(0, soft ? 1 : 2.6, 0)).addScaledVector(physics.player.velocity, 0.7);
  const live = spawnNade(g, from, vel);
  online?.threw(g.id, live.pos, vel);
};
function spawnNade(g: GrenadeDef, from: THREE.Vector3, vel: THREE.Vector3) {
  const live = grenadeSim.throw(g, from, vel);
  const m = spareModels.get(g.id)?.pop() ?? buildGun(g.id);
  m.group.position.copy(live.pos);
  m.group.visible = true;
  gfx.scene.add(m.group);
  thrown.set(live.id, m);
  return live;
}
const toEye = new THREE.Vector3(), camFwd = new THREE.Vector3();
function detonate(g: LiveGrenade) {
  const m = thrown.get(g.id)!;
  thrown.delete(g.id);
  gfx.scene.remove(m.group);
  const pool = spareModels.get(g.def.id) ?? [];
  pool.push(m); spareModels.set(g.def.id, pool);
  const pos = g.pos, dist = pos.distanceTo(gfx.camera.position);
  combat.heardShot(pos); // estouro chama a atenção dos bots
  if (g.def.kind === 'frag') {
    effects.explosion(pos);
    sfx.explosion(dist, pos);
    weapon.recoil.trauma = Math.min(1, weapon.recoil.trauma + Math.max(0, 1.1 - dist / 22));
    blastFlash.animate([{ opacity: Math.max(0.12, 0.5 - dist / 60) }, { opacity: 0 }], { duration: 160, easing: 'ease-out' });
    combat.explosion(pos, { damage: g.def.damage, radius: g.def.radius, by: 'sua granada' });
    // quebra caixas e vidros perto; barril perto explode junto
    const dir = new THREE.Vector3(), c = new THREE.Vector3();
    for (const b of [...level.colliders]) {
      if (!destructibles.has(b)) continue;
      b.getCenter(c);
      const d = c.distanceTo(pos);
      if (d < g.def.radius * 0.75) destructibles.hit(b, dir.copy(c).sub(pos).normalize(), 400 * (1 - d / g.def.radius));
    }
  } else if (g.def.kind === 'flash') {
    effects.flashBurst(pos);
    // cega quem vê o estouro: olhando para ele, mais tempo; de costas, quase nada
    let amount = 0;
    if (combat.playerAlive && dist < g.def.radius) {
      toEye.copy(pos).sub(gfx.camera.position);
      const len = toEye.length();
      const hit = len > 0.05 ? physics.raycast(gfx.camera.position, toEye.divideScalar(len), len) : null;
      if (!hit || hit.distance >= len - 0.1) {
        const facing = gfx.camera.getWorldDirection(camFwd).dot(toEye);
        amount = (1 - dist / g.def.radius) * (facing > 0.4 ? 1 : facing > -0.1 ? 0.55 : 0.15);
      }
    }
    if (amount > 0.04) flashEl.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 500 + amount * 4200, easing: 'ease-in' });
    sfx.flashbang(dist, amount, pos);
    combat.flashbang(pos, g.def.radius);
  } else {
    effects.smokeCloud(pos, g.def.radius, SMOKE_TIME);
    combat.addSmoke(pos, g.def.radius, SMOKE_TIME);
    sfx.smokePop(dist, pos);
  }
}
const grenadeEvents = {
  bounce: (g: LiveGrenade, speed: number) => sfx.clink(g.pos.distanceTo(gfx.camera.position), speed, g.pos),
  detonate,
};

gfx.setShadowRes(settings.shadowRes);
gfx.updateSun();
const showSize = () => {
  const r = gfx.resolution; $('res').textContent = `${r.width}×${r.height}`;
  effects.setViewport(r.height, settings.fov);
};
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
fx.add(settings, 'cinematic').name('Visual de cinema').onChange(() => { applyCinematic(); save(settings); });
const lt = gui.addFolder('Luz');
if (!level.sky) lt.add(settings, 'sunElevation', ...range('sunElevation'), 1).name('Altura do sol').onChange(() => gfx.updateSun(false)).onFinishChange(() => { gfx.updateSun(); save(settings); });
if (!level.sky) lt.add(settings, 'sunAzimuth', ...range('sunAzimuth'), 1).name('Direção do sol').onChange(() => gfx.updateSun(false)).onFinishChange(() => { gfx.updateSun(); save(settings); });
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
  if (on && !greeted && !online) { greeted = true; notice(`Treino · ${level.mood} · time ${teamById(team)!.name}`, `2 bots ${rivalOf(team).name} estão caçando você`); }
  if (on) openPanel(null);
  document.body.classList.toggle('playing', on);
  if (!on) { keys.clear(); weapon.setTrigger(false); weapon.setAim(false); }
}
// ---------- Menu: 1 Jogar, 2 Controles, 3 Configurações, 4 Escolher time
const menuBtns = [...document.querySelectorAll<HTMLButtonElement>('.menu-btn')];
function openPanel(name: string | null) {
  for (const b of menuBtns) {
    const on = b.dataset.panel === name;
    b.setAttribute('aria-expanded', String(on));
    $(`panel-${b.dataset.panel}`).hidden = !on;
  }
}
for (const b of menuBtns) b.addEventListener('click', () => openPanel(b.getAttribute('aria-expanded') === 'true' ? null : b.dataset.panel!));

let team: TeamId = loadTeam();
function applyTeam() {
  const mine = teamById(team)!, rival = rivalOf(team);
  $('team-now').textContent = mine.name;
  $('team-now').style.color = mine.css;
  combat.views.setTeamColor(rival.color);
  for (const el of document.querySelectorAll<HTMLButtonElement>('.team')) el.setAttribute('aria-checked', String(el.dataset.team === team));
}
for (const t of TEAMS) {
  const el = document.createElement('button');
  el.className = 'team'; el.dataset.team = t.id; el.setAttribute('role', 'radio');
  el.style.setProperty('--team', t.css);
  el.innerHTML = `<strong>${t.name}</strong><span>${t.motto}</span>`;
  el.addEventListener('click', () => { team = t.id; saveTeam(team); applyTeam(); });
  $('teams').append(el);
}
applyTeam();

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
  sfx.unlock(); // navegadores só liberam som depois de um clique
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
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (locked && e.button === 0) weapon.setTrigger(true);
  if ((locked || dragMode) && e.button === 2 && combat.playerAlive) weapon.setAim(true);
  if (dragMode) dragging = true;
});
addEventListener('mouseup', (e) => { if (e.button === 0) weapon.setTrigger(false); if (e.button === 2) weapon.setAim(false); dragging = false; });
addEventListener('mousemove', (e) => {
  if ((!locked && !dragging) || !combat.playerAlive) return; // morto não gira a câmera
  // mirando com aproximação: a mira anda mais devagar na mesma proporção
  const sens = settings.sensitivity / weapon.zoom;
  yaw -= e.movementX * sens;
  pitch = THREE.MathUtils.clamp(pitch - e.movementY * sens, -1.5, 1.5);
  look.dx += e.movementX; look.dy += e.movementY;
});
addEventListener('keydown', (e) => {
  if (online && e.code === 'Tab') { e.preventDefault(); online.showBoard(true); }
  if (!locked && !dragMode) return;
  keys.add(e.code);
  if (e.code === 'Escape' && dragMode) { dragMode = false; setPlaying(false); }
  if (['Space', 'KeyC'].includes(e.code)) e.preventDefault();
  if (!combat.playerAlive) return; // morto: sem recarregar nem trocar arma
  if (e.code === 'KeyR') weapon.reload();
  if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) weapon.selectSlot(Math.min(3, Number(e.code.slice(5))));
  if (e.code === 'KeyQ') weapon.quickSwitch();
  if (e.code === 'KeyF' && dragMode) weapon.setTrigger(true);
});
addEventListener('keyup', (e) => { if (e.code === 'Tab') online?.showBoard(false); keys.delete(e.code); if (e.code === 'KeyF') weapon.setTrigger(false); });
addEventListener('blur', () => { keys.clear(); weapon.setTrigger(false); weapon.setAim(false); });

// roda do mouse: um "clique" = uma arma (trackpads mandam dezenas de eventos seguidos)
let lastWheel = 0;
addEventListener('wheel', (e) => {
  if (!(locked || dragMode) || !combat.playerAlive || e.deltaY === 0 || performance.now() - lastWheel < 180) return;
  lastWheel = performance.now();
  weapon.cycle(e.deltaY > 0 ? 1 : -1);
}, { passive: true });

// parte do recuo fica: a mira sobe um pouco a cada tiro (o resto volta pela mola)
weapon.onShot = (def) => {
  online?.shot(def, weapon.shotsFired);
  pitch = Math.min(1.5, pitch + def.kickPitch * 0.3);
  // tiro faz barulho: os bots vêm conferir (com supressor, não escutam)
  if (!def.suppressed) combat.heardShot(physics.player.feet);
};

// ---------- Visual de cinema
// A cor de filme do mapa (saturação, contraste, tinta, vinheta, granulado) é uma
// conta no fim de cada pixel (graphics.setGrade): em CSS por cima do canvas custava ~60% do quadro.
function applyCinematic() {
  document.body.classList.toggle('cinematic', settings.cinematic);
  gfx.setGrade(settings.cinematic ? level.look : null);
}
applyCinematic();

// ---------- HUD
let hudAmmo = -1, hudReserve = -1, hudReload = false, hudWeapon = '', hudCrouch = false, hudScoped = false, hudAiming = false, hudVeil = -1;

/** aviso no centro-topo (some sozinho) */
function notice(kicker: string, title: string) {
  const n = $('notice');
  $('notice-kicker').textContent = kicker; $('notice-title').textContent = title;
  n.hidden = false;
  n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; // reinicia a animação
}
let greeted = false;
let hudHp = -1, hudRespawn = -1;
function updateHud() {
  const hp = Math.ceil(combat.playerHealth.hp);
  if (hp !== hudHp) {
    hudHp = hp;
    const f = hp / combat.playerHealth.max;
    $('health').textContent = String(hp).padStart(3, '0');
    $('health-fill').style.setProperty('--fill', String(f));
    $('health-box').classList.toggle('low', f < 0.35);
    // pouca vida: a imagem perde cor e as bordas ficam vermelhas
    document.body.classList.toggle('lowhp', f < 0.6);
    // filtro só com pouca vida (filtro de CSS na tela inteira custa um pouco a cada quadro)
    document.body.style.setProperty('--life-sat', String(f < 0.6 ? 0.25 + (f / 0.6) * 0.75 : 1));
    $('hurt').style.opacity = String(f < 0.6 ? (1 - f / 0.6) * 0.85 : 0);
  }
  const rs = combat.playerAlive ? -1 : Math.ceil(combat.respawnIn);
  if (rs !== hudRespawn) {
    hudRespawn = rs;
    if (rs >= 0) $('death-sub').textContent = `por ${combat.lastKiller} · voltando em ${rs} s`;
  }
  const crouch = physics.player.height < PLAYER.stand - 0.2;
  if (crouch !== hudCrouch) document.body.classList.toggle('crouching', (hudCrouch = crouch));
  const w = weapon.hud;
  if (weapon.current !== hudWeapon) {
    hudWeapon = weapon.current; hudAmmo = -1; hudReserve = -1; // a barra depende do tamanho do pente
    $('weapon-name').textContent = w.name;
    for (const el of $('slots').children) el.classList.toggle('on', Number((el as HTMLElement).dataset.slot) === w.slot);
  }
  if (w.ammo !== hudAmmo) {
    hudAmmo = w.ammo;
    $('ammo').textContent = String(w.ammo).padStart(3, '0');
    $('ammo-fill').style.setProperty('--fill', String(w.ammo / w.mag));
    $('ammo-box').classList.toggle('empty', w.ammo === 0);
  }
  if (w.reserve !== hudReserve) $('reserve').textContent = String((hudReserve = w.reserve));
  const scoped = weapon.scoped, aiming = weapon.aimT > 0.5;
  if (scoped !== hudScoped) document.body.classList.toggle('scoped', (hudScoped = scoped));
  if (aiming !== hudAiming) document.body.classList.toggle('aiming', (hudAiming = aiming));
  if (w.reloading !== hudReload) $('reload').hidden = !(hudReload = w.reloading);
}

// ---------- Loop
const timer = new THREE.Timer();
timer.connect(document);
let frames = 0, acc = 0, worst = 0, bob = 0;
const feet = new THREE.Vector3();
let wasAlive = true; // morreu (treino ou online): zera a sequência do locutor
gfx.renderer.setAnimationLoop((now) => {
  timer.update(now);
  const rawDt = timer.getDelta();
  const dt = Math.min(rawDt, 0.1); // física/arma nunca recebem um salto enorme
  const playing = locked || dragMode;
  const alive = combat.playerAlive;
  if (wasAlive && !alive) streak.died();
  wasAlive = alive;
  const k = (c: string) => (playing && alive && keys.has(c) ? 1 : 0);
  if (!alive) weapon.setTrigger(false);
  physics.player.setInput({
    forward: k('KeyW') - k('KeyS'), right: k('KeyD') - k('KeyA'),
    // agachar só no C: Ctrl+W fecharia a aba do navegador
    jump: !!k('Space'), crouch: !!k('KeyC'), sprint: !!k('ShiftLeft'), yaw,
    // arma pesada anda mais devagar; mirando, mais devagar ainda
    speedMult: (weapon.isGrenade ? 1 : weapon.def.speed) * (1 - weapon.aimT * 0.3),
  });
  physics.update(dt);

  const p = physics.player;
  if (p.grounded && p.speed > 0.5) bob += dt * p.speed * 1.9;
  const b = Math.sin(bob) * 0.03 * Math.min(1, p.speed / PLAYER.run);
  physics.renderFeet(feet);
  // morto: a câmera cai até o chão
  const fall = alive ? 0 : Math.min(1, (PLAYER_RESPAWN - combat.respawnIn) / 0.6);
  gfx.camera.position.set(feet.x, feet.y + (p.height - PLAYER.eye) * (1 - fall * 0.8) + b, feet.z);
  // a mira é aplicada antes da arma atirar (o tiro sai onde está a mira agora)
  // e de novo depois, com o recuo deste quadro
  const aim = () => {
    const sh = weapon.recoil.shake();
    gfx.camera.rotation.set(pitch + weapon.recoil.pitch + sh.pitch, yaw + weapon.recoil.yaw + sh.yaw, sh.roll + fall * 0.9, 'YXZ');
    gfx.camera.updateMatrixWorld();
  };
  aim();
  weapon.update(dt, p.speed, look);
  // aproximação da mira (luneta) muda o campo de visão do mundo
  const fov = settings.fov / weapon.zoom;
  if (Math.abs(gfx.camera.fov - fov) > 1e-3) { gfx.camera.fov = fov; gfx.camera.updateProjectionMatrix(); }
  aim();
  // pausado: granadas no ar também param (ninguém se fere sem poder reagir)
  if (playing || online) grenadeSim.update(dt, grenadeEvents);
  for (const g of grenadeSim.live) {
    const m = thrown.get(g.id);
    if (m) { m.group.position.copy(g.pos); m.group.rotation.copy(g.spin); }
  }
  // menu aberto / pausado: os bots também param (ninguém leva tiro sem poder reagir)
  if (playing) { combat.update(dt, (bot, out) => out.copy(bot.body.feet)); if (combat.enabled) trainingSeconds += rawDt; }
  if (online) {
    online.update(dt, { yaw, pitch, weapon: weapon.current });
    if (online.started && !online.over) onlineSeconds += rawDt;
  }
  if (destructibles.update(dt)) gfx.renderer.shadowMap.needsUpdate = true;
  effects.motes(gfx.camera.position, dt, settings.cinematic);
  effects.update(dt);
  combat.updateSmoke(dt);
  // dentro da fumaça: a tela fica cinza
  const v = Math.round(combat.smokeAt(gfx.camera.position) * 20) / 20;
  if (v !== hudVeil) veil.style.opacity = String((hudVeil = v) * 0.92);
  look = { dx: 0, dy: 0 };
  updateHud();
  if (playing || online) minimap.update(rawDt, feet.x, feet.z, yaw);
  // recarga: o mundo desfoca (entra e sai em ~150 ms); no Baixo fica sem, para poupar
  const blurTarget = weapon.state.reloading && settings.preset !== 'Baixo' ? 1 : 0;
  gfx.reloadBlur += THREE.MathUtils.clamp(blurTarget - gfx.reloadBlur, -dt / 0.15, dt / 0.15);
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

if (online) {
  online.net.connect().then(() => online.enter(loadLoadout()))
    .catch((e: Error) => { $('hint').textContent = `Sem servidor online: ${e.message} Volte ao lobby.`; });
}

// Gancho para testes automáticos (Playwright) e depuração
Object.assign(window, { __sfbr: { online, minimap, physics, weapon, grenadeSim, destructibles, effects, level, combat, settings, gfx, keys, setLook: (y: number, p: number) => { yaw = y; pitch = p; } } });
