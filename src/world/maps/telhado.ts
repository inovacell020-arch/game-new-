import * as THREE from 'three';
import * as T from '../textures';
import { assemble, boxGeo, macroVariation, MapBuilder, pbr } from '../kit';
import type { Level } from '../level';
import type { MapLook } from '../lighting';

// "Telhado Norte": topo de quatro prédios no centro da cidade, à noite.
// Os prédios são separados por vãos (becos lá embaixo) e ligados por pontes
// de tábua e de metal: são os pontos de estrangulamento do mapa. Heliponto no
// prédio nordeste, deque alto com escada, caixas d'água sobre pernas, antena.
// Ataque nasce no sul, defesa no norte. A = heliponto; B = casa de máquinas (sudoeste).

/** Noite: azul profundo, luz de sódio laranja nos postes, cidade acesa em volta */
export const TELHADO_LOOK: MapLook = {
  saturate: 0.72, contrast: 1.16, brightness: 1.14, tint: '#1a2a4a', tintOpacity: 0.36, vignette: 0.48,
  fogColor: 0x1a2030, fogDensity: 0.013,
};

const SX = 30, SZ = 24;
/** vão horizontal (entre norte e sul) e vãos verticais (entre leste e oeste) */
const GAP_Z: [number, number] = [-3, 2];
const GAP_XN: [number, number] = [-4, 0];
const GAP_XS: [number, number] = [-8, -4];
const PH = 1.25; // parapeito: mais alto que o pulo (1,1 m)
const DROP = 32; // altura dos prédios (até o beco lá embaixo)

export function buildTelhado(): Level {
  const b = new MapBuilder(0xffb060);
  const win = T.windowsTexture(141, 0.3);
  const m = {
    roof: b.mat(macroVariation(pbr(T.tarRoof()), 0.18, 8), 'concrete'),
    concrete: b.mat(macroVariation(pbr(T.concrete(11), { color: 0xb8b8bc })), 'concrete'),
    blocks: b.mat(macroVariation(pbr(T.blocks(27), { color: 0xa8a8b0 })), 'concrete'),
    plank: b.mat(pbr(T.planks(19), { color: 0x9a8a78 }), 'wood'),
    plate: b.mat(pbr(T.treadPlate(103), { metalness: 0.75 }), 'metal'),
    steel: b.mat(pbr(T.paintedMetal([96, 104, 112], 121), { metalness: 0.7 }), 'metal'),
    red: b.mat(pbr(T.paintedMetal([150, 48, 40], 123), { metalness: 0.6 }), 'metal'),
    ac: b.mat(pbr(T.paintedMetal([176, 178, 172], 127), { metalness: 0.5 }), 'metal'),
    glassDark: b.mat(new THREE.MeshStandardMaterial({ color: 0x0e1218, metalness: 0.7, roughness: 0.15 }), 'glass', true),
    // fachadas com janelas acesas (não projetam sombra: ficam abaixo do telhado ou longe)
    facade: b.mat(new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.85, emissive: 0xffffff, emissiveMap: win, emissiveIntensity: 1.1 }), 'concrete', true),
    abyss: b.mat(new THREE.MeshStandardMaterial({ color: 0x08090c, roughness: 1 }), 'concrete', true),
    neon: b.mat(new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xff3a5a, emissiveIntensity: 6 }), 'metal', true),
    neon2: b.mat(new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x3ad0ff, emissiveIntensity: 6 }), 'metal', true),
    beacon: b.mat(new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2010, emissiveIntensity: 12 }), 'metal', true),
  };
  const { metal } = b.m;

  // --- Quatro telhados (piso = y 0). Fora deles: vãos com beco lá embaixo.
  const roofs: [number, number, number, number][] = [
    [-SX, GAP_XN[0], -SZ, GAP_Z[0]], [GAP_XN[1], SX, -SZ, GAP_Z[0]],
    [-SX, GAP_XS[0], GAP_Z[1], SZ], [GAP_XS[1], SX, GAP_Z[1], SZ],
  ];
  for (const [x0, x1, z0, z1] of roofs) {
    // laje (uma caixa fina por prédio; o chão "de verdade" da física é y = 0)
    const g = boxGeo(x1 - x0, 0.3, z1 - z0, 4).translate((x0 + x1) / 2, -0.15, (z0 + z1) / 2);
    b.push(m.roof, g);
    // fachada descendo até o beco (só visual)
    b.box((x0 + x1) / 2, -DROP, (z0 + z1) / 2, x1 - x0 - 0.02, DROP - 0.3, z1 - z0 - 0.02, m.facade, 24, false);
  }
  // fundo dos becos e fundo em volta (escuro, longe)
  b.box(0, -DROP - 0.5, 0, 2 * SX + 120, 0.5, 2 * SZ + 120, m.abyss, 10, false);
  // vãos: colisor invisível rente ao chão (bots não andam por ali; nada o atinge de pé)
  const voids: THREE.Box3[] = []; // o mini mapa desenha os vãos escuros
  const gapBox = (x0: number, x1: number, z0: number, z1: number) => {
    const box = new THREE.Box3(new THREE.Vector3(x0, -0.5, z0), new THREE.Vector3(x1, 0.06, z1));
    voids.push(box);
    b.addCollider(box, 'concrete', true);
  };
  // --- Parapeitos (1,25 m) em volta de cada telhado, com vãos onde chegam as pontes
  /** parapeito ao longo de uma borda, pulando as aberturas [a,b] */
  const parapet = (fixed: number, alongX: boolean, from: number, to: number, openings: [number, number][] = []) => {
    let a = from;
    for (const [o0, o1] of [...openings.sort((p, q) => p[0] - q[0]), [to, to] as [number, number]]) {
      if (o0 - a > 0.05) {
        const mid = (a + o0) / 2, len = o0 - a;
        b.box(alongX ? mid : fixed, 0, alongX ? fixed : mid, alongX ? len : 0.3, PH, alongX ? 0.3 : len, m.concrete, 2);
        b.box(alongX ? mid : fixed, PH, alongX ? fixed : mid, alongX ? len : 0.42, 0.08, alongX ? 0.42 : len, m.concrete, 1, false);
      }
      a = Math.max(a, o1);
    }
  };
  // pontes: [eixo do vão, centro, largura]
  const bridgeH: [number, number][] = [[-18, 2.2], [16, 2.6]]; // atravessam o vão horizontal (em x)
  const bridgeN = -14, bridgeS = 13; // atravessam os vãos verticais (em z)
  const open = (c: number, w: number): [number, number] => [c - w / 2, c + w / 2];
  // bordas de fora
  parapet(-SZ + 0.15, true, -SX, GAP_XN[0]); parapet(-SZ + 0.15, true, GAP_XN[1], SX);
  parapet(SZ - 0.15, true, -SX, GAP_XS[0]); parapet(SZ - 0.15, true, GAP_XS[1], SX);
  parapet(-SX + 0.15, false, -SZ, GAP_Z[0]); parapet(-SX + 0.15, false, GAP_Z[1], SZ);
  parapet(SX - 0.15, false, -SZ, GAP_Z[0]); parapet(SX - 0.15, false, GAP_Z[1], SZ);
  // bordas do vão horizontal
  const hn = bridgeH.filter(([c]) => c < GAP_XN[0] || c > GAP_XN[1]).map(([c, w]) => open(c, w));
  parapet(GAP_Z[0] - 0.15, true, -SX, GAP_XN[0], hn); parapet(GAP_Z[0] - 0.15, true, GAP_XN[1], SX, hn);
  parapet(GAP_Z[1] + 0.15, true, -SX, GAP_XS[0], hn); parapet(GAP_Z[1] + 0.15, true, GAP_XS[1], SX, hn);
  // bordas dos vãos verticais
  parapet(GAP_XN[0] - 0.15, false, -SZ, GAP_Z[0], [open(bridgeN, 2.2)]); parapet(GAP_XN[1] + 0.15, false, -SZ, GAP_Z[0], [open(bridgeN, 2.2)]);
  parapet(GAP_XS[0] - 0.15, false, GAP_Z[1], SZ, [open(bridgeS, 2.2)]); parapet(GAP_XS[1] + 0.15, false, GAP_Z[1], SZ, [open(bridgeS, 2.2)]);

  // vãos sem as pontes (por cima da ponte os bots passam)
  const split = (from: number, to: number, holes: [number, number][]) => {
    const out: [number, number][] = []; let a = from;
    for (const [h0, h1] of holes.sort((p, q) => p[0] - q[0])) { if (h0 > a) out.push([a, h0]); a = Math.max(a, h1); }
    if (to > a) out.push([a, to]);
    return out;
  };
  for (const [x0, x1] of split(-SX, SX, bridgeH.map(([c, w]) => open(c, w)))) gapBox(x0, x1, GAP_Z[0], GAP_Z[1]);
  for (const [z0, z1] of split(-SZ, GAP_Z[0], [open(bridgeN, 2.2)])) gapBox(GAP_XN[0], GAP_XN[1], z0, z1);
  for (const [z0, z1] of split(GAP_Z[1], SZ, [open(bridgeS, 2.2)])) gapBox(GAP_XS[0], GAP_XS[1], z0, z1);

  // --- Pontes: piso (sem colisão: o chão da física é y = 0) e guarda-corpos
  const bridge = (x0: number, x1: number, z0: number, z1: number, mat: THREE.Material, alongX: boolean) => {
    const len = alongX ? x1 - x0 : z1 - z0, w = alongX ? z1 - z0 : x1 - x0;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    b.box(cx, -0.12, cz, alongX ? len + 0.6 : w, 0.12, alongX ? w : len + 0.6, mat, 1, false);
    // guarda-corpo alto o bastante para não pular (corrimão + tela)
    for (const s of [-1, 1]) {
      const ox = alongX ? 0 : s * (w / 2 - 0.05), oz = alongX ? s * (w / 2 - 0.05) : 0;
      b.box(cx + ox, 0, cz + oz, alongX ? len + 0.6 : 0.08, PH, alongX ? 0.08 : len + 0.6, metal, 1);
    }
    // vigas por baixo
    b.box(cx, -0.6, cz, alongX ? len + 0.6 : 0.2, 0.48, alongX ? 0.2 : len + 0.6, metal, 1, false);
  };
  bridge(-18 - 1.1, -18 + 1.1, GAP_Z[0] - 0.3, GAP_Z[1] + 0.3, m.plank, false);
  bridge(16 - 1.3, 16 + 1.3, GAP_Z[0] - 0.3, GAP_Z[1] + 0.3, m.plate, false);
  bridge(GAP_XN[0] - 0.3, GAP_XN[1] + 0.3, bridgeN - 1.1, bridgeN + 1.1, m.plate, true);
  bridge(GAP_XS[0] - 0.3, GAP_XS[1] + 0.3, bridgeS - 1.1, bridgeS + 1.1, m.plank, true);

  // --- Peças de telhado
  /** casa de máquinas / saída de escada (bloco com porta escura) */
  const hut = (x: number, z: number, w: number, d: number, h: number, doorFace: 'n' | 's' | 'e' | 'w') => {
    b.box(x, 0, z, w, h, d, m.blocks, 2.5);
    b.box(x, h, z, w + 0.3, 0.15, d + 0.3, m.concrete, 2, false);
    const nx = doorFace === 'e' ? 1 : doorFace === 'w' ? -1 : 0, nz = doorFace === 's' ? 1 : doorFace === 'n' ? -1 : 0;
    b.box(x + nx * (w / 2 + 0.02), 0, z + nz * (d / 2 + 0.02), nz ? 1.1 : 0.05, 2.1, nx ? 1.1 : 0.05, m.red, 1, false);
    b.box(x + nx * (w / 2 + 0.3), 2.4, z + nz * (d / 2 + 0.3), 0.3, 0.08, 0.2, b.m.lamp, 1, false);
  };
  /** ar-condicionado (cobertura baixa) */
  const ac = (x: number, z: number, along: boolean) => {
    b.box(x, 0, z, along ? 1.6 : 1.1, 1.15, along ? 1.1 : 1.6, m.ac, 1);
    b.box(x, 1.15, z, 0.7, 0.04, 0.7, b.m.recess, 1, false);
  };
  /** caixa d'água em pernas de aço: dá para passar por baixo */
  const tank = (x: number, z: number) => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(x + sx * 1.2, 0, z + sz * 1.2, 0.2, 2.4, 0.2, metal, 1);
    b.box(x, 2.4, z, 3, 0.2, 3, metal, 1);
    b.cylinder(x, z, 1.45, 2.4, m.steel, 2.6, 16);
  };
  /** claraboia baixa (cobertura de agachar) */
  const skylight = (x: number, z: number, w: number, d: number) => {
    b.box(x, 0, z, w, 0.7, d, m.concrete, 2);
    b.box(x, 0.7, z, w - 0.2, 0.04, d - 0.2, m.glassDark, 1, false);
  };

  // Noroeste (defesa): saída de escada, caixas d'água, claraboias
  hut(-24, -19, 5, 4, 3, 's');
  tank(-12, -19);
  skylight(-20, -9, 4, 2.4); skylight(-10, -8, 3, 2.4);
  ac(-26, -8, true); ac(-26, -6.4, true); ac(-7, -14, false);
  // Nordeste: heliponto (A), antena, deque alto com escada
  {
    // heliponto: placa baixa de 9 x 9 com borda
    b.box(15, 0, -14, 9, 0.12, 9, m.concrete, 2, false);
    b.sign({ kind: 'floor', lines: [{ text: 'H', size: 340, color: '#e8e2d6' }], bg: 'transparent', w: 6, h: 6, pos: [15, 0.13, -14], rotY: 0, px: [512, 512] });
    for (const [x, z] of [[10.7, -18.3], [19.3, -18.3], [10.7, -9.7], [19.3, -9.7]]) b.box(x, 0.12, z, 0.25, 0.06, 0.25, m.beacon, 1, false);
    // antena treliçada (marco alto, luz vermelha piscando no topo)
    const ax = 26, az = -20;
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) b.box(ax + sx, 0, az + sz, 0.12, 18, 0.12, metal, 1, false);
    for (let y = 1.5; y < 18; y += 1.5) { b.box(ax, y, az - 0.5, 1.1, 0.06, 0.06, metal, 1, false); b.box(ax, y, az + 0.5, 1.1, 0.06, 0.06, metal, 1, false); }
    b.addCollider(new THREE.Box3(new THREE.Vector3(ax - 0.6, 0, az - 0.6), new THREE.Vector3(ax + 0.6, 18, az + 0.6)), 'metal', true);
    b.box(ax, 18, az, 0.4, 0.4, 0.4, m.beacon, 1, false);
    // deque alto (3 m) com escada e guarda-corpo, de olho no heliponto
    const dx0 = 3, dx1 = 9, dz0 = -23.5, dz1 = -18.5, dy = 3;
    b.box((dx0 + dx1) / 2, dy - 0.25, (dz0 + dz1) / 2, dx1 - dx0, 0.25, dz1 - dz0, m.plate, 1);
    for (const x of [dx0 + 0.15, dx1 - 0.15]) for (const z of [dz0 + 0.15, dz1 - 0.15]) b.box(x, 0, z, 0.2, dy - 0.25, 0.2, metal, 1);
    b.box((dx0 + dx1) / 2 + 0.7, dy, dz1, dx1 - dx0 - 1.4, PH, 0.08, metal, 1); // frente, com vão para a escada
    b.box(dx1, dy, (dz0 + dz1) / 2, 0.08, PH, dz1 - dz0, metal, 1);
    b.box(dx0, dy, (dz0 + dz1) / 2, 0.08, PH, dz1 - dz0, metal, 1);
    b.box((dx0 + dx1) / 2, dy, dz0, dx1 - dx0, PH, 0.08, metal, 1); // fundos (colado na borda do prédio)
    b.stairs(dx0 + 0.7, dz1 + 10 * 0.35, 0, -1, 1.2, 10, m.plate, 0, dy / 10, 0.35);
    ac(22, -8, false); ac(23.7, -8, false); ac(5, -8, true);
    // caixas longe do parapeito do vão (de cima delas daria para pular para o vão)
    for (const [x, z, s] of [[11, -7.5, 1.1], [12.2, -7.6, 1.1], [11.6, -8.8, 0.9]] as const) b.crate(x, 0, z, s);
  }
  // Sudoeste: casa de máquinas (B), outdoor, caixa d'água
  {
    hut(-22, 18, 6, 5, 3.4, 'e');
    tank(-14, 20);
    skylight(-25, 8, 4, 2.4);
    ac(-12, 7, true); ac(-12, 8.6, true);
    b.sandbagWall(-16, 11, 3.2, 0);
    for (const [x, z, red] of [[-27, 13, 1], [-26.4, 13.5, 0], [-10, 22, 0]] as const) b.barrel(x, z, red ? 0x8a2a1c : 0x2e3e5a, red === 1);
  }
  // Sudeste (ataque): outdoor luminoso sobre andaime, claraboias, caixas
  {
    const bx = 12, bz = 20;
    for (const x of [bx - 4, bx, bx + 4]) b.box(x, 0, bz, 0.2, 7.2, 0.2, metal, 1);
    b.box(bx, 3.6, bz + 0.15, 9, 3.6, 0.15, metal, 1, false);
    b.sign({ kind: 'wall', lines: [{ text: 'CAFÉ NORTE', size: 150, color: '#ffe7b8' }, { text: 'ABERTO 24 HORAS', size: 60, color: '#ff6a4a' }], bg: '#1a1420', w: 8.6, h: 3.2, pos: [bx, 5.4, bz - 0.04], rotY: Math.PI, px: [1024, 380], glow: true });
    b.box(bx, 7.2, bz - 0.2, 9, 0.12, 0.3, m.neon, 1, false);
    skylight(4, 9, 4, 2.4); skylight(22, 10, 4, 2.4);
    ac(-1, 16, false); ac(27, 15, true);
    for (const [x, z, s] of [[18, 6, 1.2], [19.2, 6.1, 1.1], [3, 20, 1.2]] as const) b.crate(x, 0, z, s);
    b.sandbagWall(10, 13, 3.2, 0);
    b.box(-3, 1.6, 23.84, 4, 0.12, 0.12, m.neon2, 1, false);
  }

  // --- Postes de telhado (luz de sódio)
  for (const [x, z, ax] of [[-29, -14, 1], [-5.2, -22, 1], [29, -5, -1], [-29, 6, 1], [29, 22, -1], [-8.8, 22, 1], [-14, -3.6, 1], [8, 2.6, 1], [-29, 20, 1], [29, -22, -1]] as const) b.lampPost(x, z, 5.2, ax, 0);

  // --- Cidade em volta: prédios com janelas acesas (sem colisão, um desenho só)
  {
    let s = 5;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + r() * 0.05, dist = 70 + r() * 90;
      const x = Math.cos(a) * dist, z = Math.sin(a) * dist * 0.85;
      // a maioria fica mais baixa que o telhado (vista de cima); algumas torres passam
      const w = 12 + r() * 16, d = 12 + r() * 16, h = DROP - 14 + r() * (r() < 0.3 ? 70 : 20);
      b.box(x, -DROP, z, w, h, d, m.facade, 24, false);
      if (r() < 0.25) b.box(x, h - DROP, z, 0.6, 0.6, 0.6, m.beacon, 1, false);
    }
  }

  b.sign({ kind: 'wall', lines: [{ text: 'TELHADO NORTE', size: 100, color: '#f4efe6' }, { text: 'EDIFÍCIO AURORA · 32º ANDAR', size: 40, color: '#e8c23a' }], bg: '#22324a', w: 4.4, h: 1.3, pos: [-24, 2.2, -16.98], rotY: 0, px: [1024, 300] });

  const sites = [b.site('A', 15, -14, 6, 6, 0.12), b.site('B', -17.5, 16, 4, 4)];
  const V = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  return assemble(b, {
    voids,
    id: 'telhado', name: 'Telhado Norte', mood: 'Telhado Norte à noite',
    spawns: [V(10, 22), V(-24, -12), V(24, -6), V(-24, 5), V(-14, -22)],
    teamSpawns: { a: [V(4, 22.5), V(7, 22.5), V(16, 22.5), V(20, 22.5), V(24, 22.5)], b: [V(-27, -22.5), V(-20, -22.5), V(-17, -22.5), V(-14, -22.5), V(-27, -14)] },
    sites, bounds: new THREE.Box3(new THREE.Vector3(-SX, 0, -SZ), new THREE.Vector3(SX, 24, SZ)),
    lampColor: 0xffb060, look: TELHADO_LOOK,
    sky: { elevation: -1.5, azimuth: 300, turbidity: 2, rayleigh: 3, gain: 1.2, clouds: 0.3, stars: true, light: { elevation: 42, azimuth: 300, color: 0x9ab4ea, intensity: 1.9 } },
  });
}
