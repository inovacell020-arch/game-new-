import * as THREE from 'three';
import * as T from '../textures';
import { assemble, macroVariation, MapBuilder, pbr } from '../kit';
import type { Level } from '../level';
import type { MapLook } from '../lighting';

// "Mercado Central": feira coberta no fim da tarde. Mapa pequeno, combate de
// perto entre as bancas. Galpão de tijolo com claraboia no meio (faixa de sol
// no corredor principal), mezanino da administração ao norte, doca de carga a
// leste e ruas estreitas por fora. Ataque nasce na rua sul, defesa na rua norte.
// A = corredor principal (peixaria, oeste); B = doca de carga (leste, lado de fora).

/** Fim de tarde: luz âmbar, sombras esverdeadas, poeira no ar */
export const MERCADO_LOOK: MapLook = {
  saturate: 0.8, contrast: 1.15, brightness: 1.0, tint: '#2f5a52', tintOpacity: 0.3, vignette: 0.42,
  fogColor: 0x7e705e, fogDensity: 0.02,
};

const SX = 24, SZ = 19;

export function buildMercado(): Level {
  const b = new MapBuilder(0xffc078);
  const cloth = T.fabric(37);
  const canvas = (hex: number) => b.mat(new THREE.MeshStandardMaterial({ ...cloth, color: hex, roughness: 0.95, side: THREE.DoubleSide }), 'sand', false);
  const m = {
    brick: b.mat(macroVariation(pbr(T.bricks(65))), 'concrete'),
    plaster: b.mat(macroVariation(pbr(T.plaster([214, 200, 172], 57)), 0.15, 6), 'concrete'),
    concrete: b.mat(macroVariation(pbr(T.concrete(7))), 'concrete'),
    counter: b.mat(pbr(T.tiles([60, 120, 110], [220, 214, 196], 95)), 'concrete'),
    wood: b.mat(pbr(T.planks(17), { color: 0xb89878 }), 'wood'),
    roof: b.mat(pbr(T.corrugated(23), { color: 0x6e6a62, metalness: 0.5 }), 'metal'),
    green: b.mat(pbr(T.paintedMetal([58, 112, 98], 119), { metalness: 0.5 }), 'metal'),
    asphalt: b.mat(macroVariation(pbr(T.asphalt()), 0.2, 9), 'concrete', true),
    van: b.mat(new THREE.MeshStandardMaterial({ color: 0xd8d0c0, metalness: 0.5, roughness: 0.4 }), 'metal'),
    glassDark: b.mat(new THREE.MeshStandardMaterial({ color: 0x14181c, metalness: 0.6, roughness: 0.2 }), 'glass', true),
    produce: [0xb8402a, 0xd89a2a, 0x6a8a32, 0x8a3a5a].map((c) => b.mat(new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }), 'wood')),
  };
  const awnings = [canvas(0x8a2e22), canvas(0x2e5a6a), canvas(0xc89a3a), canvas(0x3a6a3a)];
  const { metal } = b.m;
  // dentro: ladrilho; fora: asfalto (faixa de rua em volta)
  b.ground(2 * SX + 8, 2 * SZ + 8, T.tiles([128, 70, 58], [178, 170, 152], 93), 1.8, { color: 0xd8d0c8 });
  for (const z of [-15.5, 15.5]) b.box(0, 0, z, 2 * SX, 0.015, 7, m.asphalt, 4, false);
  b.box(21.5, 0, 0, 5, 0.015, 24, m.asphalt, 4, false);
  b.box(-21.5, 0, 0, 5, 0.015, 24, m.asphalt, 4, false);

  // --- Muro de fora (fachadas dos prédios vizinhos)
  const WH = 8;
  b.box(0, 0, -SZ, 2 * SX + 0.5, WH, 0.5, m.plaster, 2.5); b.box(0, 0, SZ, 2 * SX + 0.5, WH, 0.5, m.plaster, 2.5);
  b.box(-SX, 0, 0, 0.5, WH, 2 * SZ, m.plaster, 2.5); b.box(SX, 0, 0, 0.5, WH, 2 * SZ, m.plaster, 2.5);
  for (const z of [-SZ + 0.27, SZ - 0.27]) for (let x = -20; x <= 20; x += 5) {
    const nz = z < 0 ? 1 : -1;
    b.box(x, 3.2, z, 1.4, 1.8, 0.06, m.glassDark, 1, false); b.box(x, 5.8, z, 1.4, 1.5, 0.06, m.glassDark, 1, false);
    b.box(x, 3.05, z + nz * 0.08, 1.7, 0.15, 0.25, m.concrete, 1, false);
  }

  // --- Galpão: x -18..18, z -12..12, paredes de 6 m, claraboia no meio
  const X = 18, Z = 12, H = 6, t = 0.5, door = 3;
  /** parede com portas (centros) ao longo de um eixo */
  const wall = (fixed: number, alongX: boolean, from: number, to: number, doors: number[], dw = door, dh = 3.4) => {
    let a = from;
    for (const d of [...doors, Infinity]) {
      const c = d === Infinity ? to : d - dw / 2;
      if (c - a > 0.05) {
        const mid = (a + c) / 2, len = c - a;
        b.box(alongX ? mid : fixed, 0, alongX ? fixed : mid, alongX ? len : t, H, alongX ? t : len, m.brick, 2.5);
      }
      if (d !== Infinity) {
        b.box(alongX ? d : fixed, dh, alongX ? fixed : d, alongX ? dw : t, H - dh, alongX ? t : dw, m.brick, 2.5);
        a = d + dw / 2;
      }
    }
  };
  wall(Z, true, -X - t / 2, X + t / 2, [-12, 0, 12]);
  wall(-Z, true, -X - t / 2, X + t / 2, [-12, 0, 12]);
  wall(-X, false, -Z, Z, [0], 4);
  wall(X, false, -Z, Z, [-6, 6], 4, 3.8);
  // telhado em duas metades + chapéu alto sobre a claraboia (abertura de 3 m)
  for (const zc of [-7.25, 7.25]) b.box(0, H, zc, 2 * X + 1, 0.25, 10.5, m.roof, 3);
  b.box(0, H + 2.2, 0, 2 * X + 1, 0.2, 4.4, m.roof, 3, false);
  for (let x = -X; x <= X; x += 6) for (const z of [-1.6, 1.6]) b.box(x, H, z, 0.2, 2.2, 0.2, metal, 1, false);
  b.godRays([-12, -4, 4, 12].map((x) => ({ x, y: H + 1.6, z: 0, dx: 0.35, dz: 0.15, w: 2.6, len: 8 })), 0xffd8a0, 0.06);
  // colunas de ferro (cobertura fina)
  for (const x of [-12, -6, 6, 12]) for (const z of [-4.8, 4.8]) b.box(x, 0, z, 0.4, H, 0.4, m.green, 1);
  for (let x = -16; x <= 16; x += 4) b.box(x, H - 0.3, 0, 0.18, 0.3, 2 * Z, metal, 1, false);

  // --- Bancas: balcão na cintura (cobertura), prateleira atrás, toldo colorido
  let k = 0;
  const stall = (x: number, z: number, face: 1 | -1) => {
    const w = 3.4;
    b.box(x, 0, z, w, 1.0, 0.9, m.counter, 1);
    b.box(x, 0, z - face * 1.3, w, 1.9, 0.5, m.wood, 1.5); // prateleira (de costas)
    for (const sx of [-w / 2 + 0.1, w / 2 - 0.1]) b.box(x + sx, 0, z - face * 1.5, 0.1, 2.6, 0.1, metal, 1, false);
    // toldo inclinado (sem colisão)
    const g = new THREE.PlaneGeometry(w + 0.3, 2.1).rotateX(-Math.PI / 2 + face * 0.32).translate(x, 2.55, z - face * 0.55);
    b.push(awnings[k % awnings.length], g);
    // frutas/verduras em montes no balcão (sem colisão: o balcão já segura)
    for (let i = 0; i < 3; i++) {
      const p = new THREE.SphereGeometry(0.3, 8, 6).scale(1.4, 0.55, 1).translate(x - 1.1 + i * 1.1, 1.08, z);
      b.push(m.produce[(k + i) % m.produce.length], p);
    }
    k++;
  };
  for (const x of [-14.5, -9.5, -3.4, 3.4, 9.5, 14.5]) {
    stall(x, -8.6, 1); stall(x, 8.6, -1);
    if (Math.abs(x) > 4) { stall(x, -4.6, -1); stall(x, 4.6, 1); }
  }
  // caixotes de feira (quebram) e barris
  for (const [x, z, s] of [[-7, -2.6, 0.9], [-6.2, -2.5, 0.9], [-6.6, -2.4, 0.7], [7.2, 2.6, 0.9], [8, 2.5, 0.9], [-16.6, 2.4, 1.1], [16.2, -2.4, 1], [0.5, -6.4, 0.9], [-1.2, 6.6, 0.9]] as const) b.crate(x, 0, z, s);
  b.crate(-6.6, 0.9, -2.5, 0.8);
  for (const [x, z, red] of [[-16.8, -6.4, 0], [16.8, 6.4, 1], [2, -11, 0]] as const) b.barrel(x, z, red ? 0x8a2a1c : 0x2e5a6a, red === 1);
  // luminárias penduradas sobre os corredores (todas a 4,3 m)
  for (const x of [-12, -4, 4, 12]) for (const z of [-6.6, 6.6]) b.hangingLamp(x, 4.3, z, H);
  for (const x of [-15, -9, 9, 15]) b.hangingLamp(x, 4.3, -10.6, H);

  // --- Mezanino da administração (norte, x -16..-6) a 3 m, com escada e guarda-corpo
  {
    const y = 3, z0 = -Z + t / 2, z1 = z0 + 3, x0 = -16, x1 = -6;
    b.box((x0 + x1) / 2, y - 0.3, (z0 + z1) / 2, x1 - x0, 0.3, z1 - z0, m.wood, 1.5);
    b.box((x0 + x1 - 1.2) / 2, y, z1, x1 - x0 - 1.2, 1, 0.08, metal, 1);
    for (const x of [x0 + 0.2, x1 - 0.2]) b.box(x, 0, z1 - 0.2, 0.25, y - 0.3, 0.25, m.green, 1);
    const n = 10, run = 0.4;
    b.stairs(x1 - 0.6, z1 + n * run, 0, -1, 1.2, n, m.wood, 0, y / n, run);
    // escritório com janela de vidro para o salão
    b.box(-14.5, y, z0 + 1.2, 3, 2.6, 0.12, m.plaster, 2.5);
    b.pane(-12.3, y + 1.6, z0 + 1.2, 1.4, 1, 0, 1);
    b.box(-11.3, y, z0 + 1.2, 0.6, 2.6, 0.12, m.plaster, 2.5);
    b.pools.push(new THREE.Vector3(-11, 0, -9));
  }

  // --- Doca de carga (leste, fora do galpão): plataforma, van, paletes
  {
    b.box(19.5, 0, 0, 2.6, 1.0, 9, m.concrete, 2); // plataforma (sobe pela rampa de degraus)
    b.stairs(19.5, -4.5 - 1.2, 0, 1, 2.6, 3, m.concrete, 0, 1 / 3, 0.4);
    b.box(22.3, 0, -9, 2.2, 2.2, 5, m.van, 1); b.box(22.3, 0, -6.1, 2.2, 1.6, 0.8, m.van, 1);
    b.box(22.3, 1.5, -6.12, 1.9, 0.6, 0.06, m.glassDark, 1, false);
    for (const [x, z, s] of [[21.6, 7, 1.2], [21.6, 8.3, 1.2], [22.8, 7.6, 1.1]] as const) b.crate(x, 0, z, s);
    b.sandbagWall(22, 1, 2.6, Math.PI / 2);
    b.lampPost(23.2, 12, 6.2, -1, 0);
  }
  // --- Ruas norte e sul: carro, mesas de bar, bancas de jornal
  b.box(-8, 0, 15.6, 4.2, 1.1, 1.9, m.van, 1); b.box(-8, 1.1, 15.6, 2.2, 0.6, 1.8, m.glassDark, 1);
  b.box(9, 0, -15.6, 1.8, 2.3, 1.4, m.green, 1); // banca de jornal
  for (const [x, z] of [[4, 16.4], [6.5, 16.6], [-14, -16.2]] as const) b.box(x, 0, z, 0.9, 0.75, 0.9, m.wood, 1);
  b.sandbagWall(-16, 15, 3.2, 0); b.sandbagWall(15, -15, 3.2, 0);
  for (const [x, z] of [[-20, 14], [20, -14], [-4, -17.6], [16, 17.6]]) b.lampPost(x, z, 6.2, x < 0 ? 1 : -1, 0);

  b.sign({ kind: 'wall', lines: [{ text: 'MERCADO CENTRAL', size: 104, color: '#f4efe6' }, { text: 'DESDE 1958', size: 50, color: '#e8c23a' }], bg: '#2f5a52', w: 6, h: 1.6, pos: [0, 4.6, Z + 0.27], rotY: 0, px: [1024, 280] });
  b.sign({ kind: 'wall', lines: [{ text: 'PEIXARIA', size: 120, color: '#f4efe6' }], bg: '#2e4a6a', w: 2.6, h: 0.8, pos: [-14.5, 2.4, -8.6 - 1.56], rotY: 0, px: [640, 200] });
  b.sign({ kind: 'wall', lines: [{ text: 'DOCA', size: 130, color: '#111' }, { text: 'CARGA E DESCARGA', size: 44, color: '#111' }], bg: '#e8c23a', w: 2, h: 1, pos: [X + 0.27, 4.4, 6], rotY: Math.PI / 2, px: [512, 256] });

  const sites = [b.site('A', -10, 0, 6, 5), b.site('B', 21.5, 3.5, 4, 4)];
  const V = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  return assemble(b, {
    id: 'mercado', name: 'Mercado Central', mood: 'Mercado Central no fim da tarde',
    spawns: [V(0, 16), V(0, -16), V(-21.5, 0), V(14, 14), V(-14, -14)],
    teamSpawns: { a: [V(0, 16.5), V(-3, 16.5), V(3, 16.5), V(12, 16.5), V(-12, 17)], b: [V(0, -16.5), V(-3, -16.5), V(3, -16.5), V(-9, -16.5), V(13, -16.5)] },
    sites, bounds: new THREE.Box3(new THREE.Vector3(-SX, 0, -SZ), new THREE.Vector3(SX, 22, SZ)),
    lampColor: 0xffc078, look: MERCADO_LOOK,
    sky: { elevation: 22, azimuth: 250, turbidity: 5, rayleigh: 1.6, gain: 0.12, clouds: 0.4, light: { elevation: 34, azimuth: 250, color: 0xffc890, intensity: 2.8 } },
  });
}
