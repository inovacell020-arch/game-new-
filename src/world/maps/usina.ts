import * as THREE from 'three';
import * as T from '../textures';
import { assemble, macroVariation, MapBuilder, pbr } from '../kit';
import type { Level } from '../level';
import type { MapLook } from '../lighting';

// "Usina 7": usina abandonada num dia nublado. Salão das turbinas ao norte
// (passarela a 4 m, raios de luz pelas janelas altas), pátio de tanques e
// transformadores ao sul, túnel de serviço a oeste ligando os dois lados.
// Ataque nasce no sul, defesa no canto noroeste.
// A = entre as turbinas (dentro do salão); B = pátio dos transformadores.

/** Industrial: verde-oliva acinzentado, contraste alto, neblina de poeira */
export const USINA_LOOK: MapLook = {
  saturate: 0.62, contrast: 1.18, brightness: 1.0, tint: '#4a5a2e', tintOpacity: 0.34, vignette: 0.44,
  fogColor: 0x5a5e50, fogDensity: 0.017,
};

const SX = 34, SZ = 30;

export function buildUsina(): Level {
  const b = new MapBuilder(0xfff0d0);
  const m = {
    blocks: b.mat(macroVariation(pbr(T.blocks(23), { color: 0xb8b4a8 })), 'concrete'),
    concrete: b.mat(macroVariation(pbr(T.concrete(3))), 'concrete'),
    brick: b.mat(macroVariation(pbr(T.bricks(63), { color: 0xc0a898 })), 'concrete'),
    plate: b.mat(pbr(T.treadPlate(), { metalness: 0.75 }), 'metal'),
    green: b.mat(pbr(T.paintedMetal([92, 112, 84]), { metalness: 0.6 }), 'metal'),
    yellow: b.mat(pbr(T.paintedMetal([196, 158, 52], 113), { metalness: 0.5 }), 'metal'),
    grey: b.mat(pbr(T.paintedMetal([128, 132, 130], 117), { metalness: 0.6 }), 'metal'),
    roof: b.mat(pbr(T.corrugated(19), { color: 0x7a7e78, metalness: 0.6 }), 'metal'),
    // marcos fora do mapa: não projetam sombra (estão fora do mapa de sombra)
    far: b.mat(macroVariation(pbr(T.concrete(9), { color: 0x9a9890 }), 0.3, 20), 'concrete', true),
  };
  const { metal, strip } = b.m;
  b.ground(2 * SX + 10, 2 * SZ + 10, T.dirt(), 4, { color: 0xb8b0a0 });
  // pátio cimentado em volta do salão (placas)
  const slab = b.mat(macroVariation(pbr(T.pavers(43)), 0.2, 11), 'concrete', true);
  b.box(0, 0, -10, 2 * SX, 0.02, 40, slab, 4, false);

  // --- Muro do perímetro
  const WH = 5;
  b.box(0, 0, -SZ, 2 * SX + 0.5, WH, 0.5, m.blocks, 2.5); b.box(0, 0, SZ, 2 * SX + 0.5, WH, 0.5, m.blocks, 2.5);
  b.box(-SX, 0, 0, 0.5, WH, 2 * SZ, m.blocks, 2.5); b.box(SX, 0, 0, 0.5, WH, 2 * SZ, m.blocks, 2.5);
  for (let x = -SX + 4; x < SX; x += 8) { b.box(x, 0, SZ, 0.9, WH + 0.5, 0.9, m.concrete, 2); b.box(x, 0, -SZ, 0.9, WH + 0.5, 0.9, m.concrete, 2); }

  // --- Salão das turbinas: x -20..20, z -26..-10, 11 m de altura
  const H = 11, t = 0.5, zN = -26, zS = -10, xW = -20, xE = 20, zc = (zN + zS) / 2;
  b.box(0, 0, zN, 40, H, t, m.brick, 2.5);
  // sul: duas portas de 4 m (x = -10 e x = 10)
  for (const [a, c] of [[-20, -12], [-8, 8], [12, 20]]) b.box((a + c) / 2, 0, zS, c - a, H, t, m.brick, 2.5);
  for (const x of [-10, 10]) b.box(x, 4.2, zS, 4, H - 4.2, t, m.brick, 2.5);
  // oeste/leste: portão de 6 m no meio
  for (const x of [xW, xE]) {
    b.box(x, 0, zN + 2.5, t, H, 5, m.brick, 2.5); b.box(x, 0, zS - 2.5, t, H, 5, m.brick, 2.5);
    b.box(x, 5, zc, t, H - 5, 6, m.brick, 2.5);
  }
  b.box(0, H, zc, 41, 0.3, 17, m.roof, 4);
  // janelas altas (vidros quebram) e raios de luz entrando por elas
  const rays: { x: number; y: number; z: number; dx: number; dz: number; w: number; len: number }[] = [];
  for (let x = -16; x <= 16; x += 8) {
    b.pane(x, 8.5, zS + t / 2, 3, 2.2, 0, 1);
    rays.push({ x, y: 8.6, z: zS - 0.5, dx: 0.15, dz: -0.75, w: 2.6, len: 9.5 });
  }
  b.godRays(rays, 0xf2ecd0, 0.075);
  // vigas e lâmpadas de faixa
  for (let x = -16; x <= 16; x += 8) { b.box(x, H - 0.8, zc, 0.4, 0.6, 15.5, metal, 2, false); b.box(x, H - 0.95, zc, 0.25, 0.08, 6, strip, 2, false); }
  // turbinas (A fica entre elas)
  for (const x of [-9, 9]) {
    b.box(x, 0, zc, 8, 1.2, 4.2, m.concrete, 2); // base
    b.box(x, 1.2, zc, 7, 2, 3.4, m.green, 2);
    b.pipe(x, 3.4, zc, 1.5, 6.4, 'x', m.green);
    b.box(x + (x < 0 ? -4.4 : 4.4), 0, zc, 1.6, 2.8, 2.6, m.yellow, 2); // gerador
  }
  // passarela norte a 4 m com escadas nas duas pontas
  const cy = 4, cz0 = zN + t / 2, cz1 = cz0 + 2.2;
  b.box(0, cy - 0.3, (cz0 + cz1) / 2, 38, 0.3, cz1 - cz0, m.plate, 1);
  for (const [a, c] of [[-19, -17.6], [-14.4, 14.4], [17.6, 19]]) b.box((a + c) / 2, cy, cz1, c - a, 1, 0.08, metal, 1);
  for (const x of [-16, 16]) {
    const n = 13, rise = cy / n, run = 0.36;
    b.stairs(x, cz1 + n * run, 0, -1, 1.4, n, m.plate, 0, rise, run);
  }
  for (let x = -18; x <= 18; x += 6) b.box(x, 0, cz1 - 0.15, 0.25, cy - 0.3, 0.25, metal, 1); // pilares da passarela
  // caixas e barris no salão
  for (const [x, z, s] of [[-2.5, -14, 1.2], [-1.3, -14.2, 1.1], [2, -22, 1.2], [3.2, -22, 1.2], [2.6, -20.8, 1], [-17, -13, 1.3], [17, -21, 1.2]] as const) b.crate(x, 0, z, s);
  b.crate(2.6, 1.2, -22, 1);
  for (const [x, z, red] of [[-14, -13, 1], [-13.4, -12.4, 0], [14, -13.5, 0], [13.3, -13, 1]] as const) b.barrel(x, z, red ? 0x8a2a1c : 0x3a4a5a, red === 1);
  for (let x = -16; x <= 16; x += 8) b.pools.push(new THREE.Vector3(x, 0, zc + (x % 16 ? 3.5 : 0)));

  // --- Túnel de serviço a oeste (x -32..-10, z 4.5..7.5): escuro, luz de faixa
  {
    const z0 = 4.5, z1 = 7.5, x0 = -33.75, x1 = -10, h = 3.2;
    b.box((x0 + x1) / 2, 0, z0, x1 - x0, h, 0.4, m.concrete, 2);
    // parede sul com uma saída lateral (x -21..-19)
    b.box((x0 - 21) / 2, 0, z1, -21 - x0, h, 0.4, m.concrete, 2); b.box((-19 + x1) / 2, 0, z1, x1 + 19, h, 0.4, m.concrete, 2);
    b.box((x0 + x1) / 2, h, (z0 + z1) / 2, x1 - x0, 0.4, z1 - z0 + 0.4, m.concrete, 2);
    for (let x = -30; x <= -13; x += 5) b.box(x, h - 0.1, (z0 + z1) / 2, 1.4, 0.06, 0.15, strip, 1, false);
    // canos em cima do túnel
    for (const dz of [-0.7, 0, 0.7]) b.pipe((x0 + x1) / 2, h + 0.7, (z0 + z1) / 2 + dz, 0.28, x1 - x0, 'x', dz ? m.grey : m.yellow);
    b.sign({ kind: 'wall', lines: [{ text: 'TÚNEL 2', size: 110, color: '#111' }, { text: 'ACESSO RESTRITO', size: 46, color: '#3a2a10' }], bg: '#d8b23a', w: 2.2, h: 0.9, pos: [x1 + 0.02, 2.2, (z0 + z1) / 2 - 2.2], rotY: Math.PI / 2, px: [640, 260] });
  }

  // --- Pátio sul: tanques, transformadores (B), rack de canos, sala de controle
  b.cylinder(-2, 10, 3.6, 7, m.grey); b.box(-2, 7, 10, 7.4, 0.3, 7.4, m.grey, 1, false);
  b.cylinder(8, 12, 2.6, 5.5, m.green);
  b.cylinder(-12, 14, 2.2, 4.5, m.yellow);
  // rack de canos atravessando o pátio a 5 m (pilares com colisão)
  for (let x = -6; x <= 30; x += 6) { b.box(x, 0, 2, 0.4, 5, 0.4, metal, 1); b.box(x, 5, 2, 0.5, 0.3, 2.2, metal, 1, false); }
  for (const dz of [-0.6, 0, 0.6]) b.pipe(12, 5.5, 2 + dz, 0.3, 37, 'x', dz ? m.grey : m.green);
  // transformadores (ponto B no meio deles)
  for (const [x, z] of [[14, 20], [22, 20], [18, 25.5]] as const) {
    b.box(x, 0, z, 3, 0.4, 2.4, m.concrete, 2);
    b.box(x, 0.4, z, 2.4, 2.6, 1.8, m.grey, 1);
    for (let i = -1; i <= 1; i++) b.box(x + i * 0.7, 0.6, z + 0.95, 0.08, 2, 0.15, metal, 1, false); // aletas
    for (const k of [-0.6, 0, 0.6]) b.cylinder(x + k, z, 0.12, 0.7, m.yellow, 3, 8); // isoladores
  }
  b.sandbagWall(18, 15.5, 4, 0);
  b.box(26, 0, 14, 0.4, 1.1, 5, m.concrete, 2); // mureta
  // sala de controle (aberta, com janelas que quebram)
  {
    const x = -24, z = 21, W = 10, D = 7, h = 3.4, tt = 0.3;
    b.box(x, 0, z + D / 2, W, h, tt, m.blocks, 2.5);
    b.box(x - 3.2, 0, z - D / 2, 3.6, h, tt, m.blocks, 2.5); b.box(x + 3.2, 0, z - D / 2, 3.6, h, tt, m.blocks, 2.5);
    b.box(x, 2.4, z - D / 2, 2.8, h - 2.4, tt, m.blocks, 2.5);
    b.box(x - W / 2, 0, z, tt, h, D, m.blocks, 2.5);
    b.box(x + W / 2, 0, z + 2, tt, h, 3, m.blocks, 2.5); b.box(x + W / 2, 0, z - 2.25, tt, h, 2.5, m.blocks, 2.5);
    b.box(x + W / 2, 2.4, z - 0.25, tt, h - 2.4, 1.5, m.blocks, 2.5);
    for (const sx of [-3.2, 3.2]) b.pane(x + sx, 1.9, z - D / 2 - 0.16, 2.2, 1, 0, -1);
    b.box(x, h, z, W + 0.3, 0.25, D + 0.3, m.concrete, 2);
    b.box(x - 2, 0, z + 2.4, 4, 1, 1, m.grey, 1); // painel de controle
    b.box(x + 2, 0, z + 1.5, 1.8, 0.8, 0.9, m.grey, 1);
    b.pools.push(new THREE.Vector3(x, 0, z));
    b.sign({ kind: 'wall', lines: [{ text: 'CONTROLE', size: 100, color: '#f4efe6' }], bg: '#2e4a3a', w: 2.4, h: 0.7, pos: [x, 2.95, z - D / 2 - 0.17], rotY: Math.PI, px: [640, 200] });
  }
  // cobertura espalhada no pátio
  for (const [x, z, s] of [[-6, 22, 1.3], [-4.7, 22, 1.3], [-5.3, 22.1, 1.1], [4, 18, 1.2], [28, 8, 1.3], [29.3, 8.2, 1.2], [-28, -4, 1.3], [-28, -2.7, 1.2], [26, -4, 1.3]] as const) b.crate(x, 0, z, s);
  b.crate(-5.3, 1.3, 22.1, 1);
  for (const [x, z, red] of [[2, 24, 1], [2.6, 24.5, 0], [-16, 25, 0], [30, 20, 1], [-30, 12, 1], [24, 5, 0]] as const) b.barrel(x, z, red ? 0x8a2a1c : 0x3a4a5a, red === 1);
  b.sandbagWall(-6, -4, 4, 0); b.sandbagWall(6, -5, 4, 0); b.sandbagWall(-25, -14, 4, Math.PI / 2); b.sandbagWall(26, -16, 4, Math.PI / 2);
  // caminhão velho parado (cobertura grande)
  b.box(-14, 0.5, -3, 7, 2.8, 2.5, m.green, 1);
  b.box(-18.6, 0.5, -3, 2.2, 2.4, 2.5, m.yellow, 1);
  b.box(-16, 0, -3, 9, 0.5, 2, metal, 1);

  // --- Postes
  for (const [x, z] of [[-30, -6], [30, -6], [-8, 28.6], [12, 9], [30, 26], [-30, 28.6]]) b.lampPost(x, z, 6.5, x < 0 ? 1 : -1, 0);

  // --- Marcos fora do muro (sem colisão): torre de resfriamento e chaminé
  {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 12; i++) { const y = i / 12; pts.push(new THREE.Vector2(11 - 5 * Math.sin(y * Math.PI * 0.85) + y * 1.5, y * 30)); }
    const g = new THREE.LatheGeometry(pts, 32).translate(-52, 0, -62);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 30, uv.getY(i) * 12);
    b.push(m.far, g);
    b.cylinder(36, -46, 2.2, 42, m.far, 0, 16);
    b.colliders.pop(); // a chaminé fica fora do mapa: sem colisor
    for (let i = 0; i < 3; i++) b.box(36, 30 + i * 5, -46, 4.8, 0.4, 4.8, m.far, 1, false);
  }

  b.sign({ kind: 'wall', lines: [{ text: 'USINA 7', size: 150, color: '#f4efe6' }, { text: 'SALÃO DAS TURBINAS', size: 50, color: '#e8c23a' }], bg: '#3a4a32', w: 6, h: 2, pos: [0, 6.5, zS + 0.27], rotY: 0, px: [1024, 340] });
  b.sign({ kind: 'wall', lines: [{ text: 'PERIGO', size: 120, color: '#111' }, { text: 'ALTA TENSÃO', size: 70, color: '#111' }], bg: '#e8c23a', w: 1.8, h: 1.1, pos: [26.22, 0.6, 14], rotY: Math.PI / 2, px: [512, 320] });

  const sites = [b.site('A', 0, zc, 6, 6), b.site('B', 18, 22, 5, 3)];
  const V = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  return assemble(b, {
    id: 'usina-7', name: 'Usina 7', mood: 'Usina 7 num dia nublado',
    spawns: [V(0, 27), V(-30, -27), V(30, -10), V(-28, 16), V(0, -6)],
    teamSpawns: { a: [V(0, 27.5), V(-3, 27.5), V(3, 27.5), V(6, 27.5), V(-9, 27.5)], b: [V(-30, -27.5), V(-27, -27.5), V(-24, -27.5), V(-31, -24), V(-27, -24)] },
    sites, bounds: new THREE.Box3(new THREE.Vector3(-SX, 0, -SZ), new THREE.Vector3(SX, 22, SZ)),
    lampColor: 0xd8e4d0, look: USINA_LOOK,
    sky: { elevation: 30, azimuth: 200, turbidity: 10, rayleigh: 0.6, gain: 0.1, clouds: 0.85, light: { elevation: 38, azimuth: 200, color: 0xdfe2cc, intensity: 1.7 } },
  });
}
