import * as THREE from 'three';
import * as T from '../textures';
import { assemble, macroVariation, MapBuilder, pbr } from '../kit';
import type { Level } from '../level';
import type { MapLook } from '../lighting';

// "Vila Aurora": vila de casas coloridas ao amanhecer. Praça com coreto no
// meio, igreja com torre ao norte, becos estreitos e lajes com escada por fora
// (dá para subir e atirar de cima). Combate médio na praça, curto nos becos.
// Ataque nasce no sul, defesa atrás da igreja. A = coreto, B = dentro da igreja.

/** Amanhecer: luz dourada baixa vindo do leste, sombras rosadas, neblina leitosa */
export const VILA_LOOK: MapLook = {
  saturate: 0.8, contrast: 1.12, brightness: 1.02, tint: '#7a4c3c', tintOpacity: 0.3, vignette: 0.4,
  fogColor: 0xa89a94, fogDensity: 0.016,
};

const S = 32; // metade do mapa

export function buildVila(): Level {
  const b = new MapBuilder(0xffe2b8);
  const LAMP = 0x8a6a48; // amanhecer: lâmpadas ainda acesas, mas fracas perto do dia
  const plasterMaps = T.plaster([236, 230, 218]);
  const paint = (hex: number) => b.mat(macroVariation(pbr(plasterMaps, { color: hex }), 0.15, 6), 'concrete');
  const walls = [paint(0xe8b8a8), paint(0xf0d890), paint(0x9cc4cc), paint(0xb8d0a0), paint(0xf2ece2), paint(0xe0a070)];
  const m = {
    tiles: b.mat(pbr(T.roofTiles()), 'concrete'),
    brick: b.mat(macroVariation(pbr(T.bricks())), 'concrete'),
    concrete: b.mat(macroVariation(pbr(T.concrete(5))), 'concrete'),
    wood: b.mat(pbr(T.planks(13), { color: 0xc8b8a0 }), 'wood'),
    leaves: b.mat(new THREE.MeshStandardMaterial({ color: 0x46602f, roughness: 0.85 }), 'wood'),
    bark: b.mat(new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.95 }), 'wood'),
    tank: b.mat(new THREE.MeshStandardMaterial({ color: 0x2f6f9a, roughness: 0.55 }), 'metal'),
    car: b.mat(new THREE.MeshStandardMaterial({ color: 0x7a2a22, metalness: 0.6, roughness: 0.35 }), 'metal'),
    car2: b.mat(new THREE.MeshStandardMaterial({ color: 0xd8d2c4, metalness: 0.6, roughness: 0.35 }), 'metal'),
    tire: b.mat(new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }), 'metal'),
    window: b.mat(new THREE.MeshStandardMaterial({ color: 0x14181c, metalness: 0.6, roughness: 0.2 }), 'glass', true),
  };
  const { metal } = b.m;
  b.ground(2 * S + 8, 2 * S + 8, T.cobbles(), 3);

  // --- Muro de fora (fundo das casas da borda)
  const WH = 7; // alto: das lajes (4,3 m com a caixa d'água) não dá para pular para fora
  b.box(0, 0, -S, 2 * S + 0.5, WH, 0.5, m.brick, 2.5); b.box(0, 0, S, 2 * S + 0.5, WH, 0.5, m.brick, 2.5);
  b.box(-S, 0, 0, 0.5, WH, 2 * S, m.brick, 2.5); b.box(S, 0, 0, 0.5, WH, 2 * S, m.brick, 2.5);

  /** janelas falsas (escuras, com moldura) numa fachada; nx/nz = para fora */
  const fakeWindows = (x: number, z: number, len: number, alongX: boolean, n: number, nx: number, nz: number, y: number) => {
    for (let i = 0; i < n; i++) {
      const o = -len / 2 + (len / n) * (i + 0.5);
      const cx = alongX ? x + o : x + nx * 0.02, cz = alongX ? z + nz * 0.02 : z + o;
      b.box(cx, y, cz, alongX ? 1 : 0.06, 1.3, alongX ? 0.06 : 1, m.window, 1, false);
      b.box(cx + nx * 0.03, y - 0.12, cz + nz * 0.03, alongX ? 1.3 : 0.14, 0.12, alongX ? 0.14 : 1.3, m.concrete, 1, false);
    }
  };

  /** casa fechada (bloco) com telhado de telha e janelas; h = altura da parede */
  const house = (x: number, z: number, w: number, d: number, h: number, wall: THREE.Material) => {
    b.box(x, 0, z, w, h, d, wall, 2.5);
    b.box(x, h, z, w + 0.6, 0.35, d + 0.6, m.tiles, 1.5, false);
    b.box(x, h + 0.35, z, w - 1, 0.5, d - 1, m.tiles, 1.5, false);
    for (const y of h > 4 ? [1.2, 4.2] : [1.2]) {
      fakeWindows(x, z + d / 2, w - 1, true, Math.max(1, Math.floor(w / 3)), 0, 1, y);
      fakeWindows(x, z - d / 2, w - 1, true, Math.max(1, Math.floor(w / 3)), 0, -1, y);
      fakeWindows(x + w / 2, z, d - 1, false, Math.max(1, Math.floor(d / 3)), 1, 0, y);
      fakeWindows(x - w / 2, z, d - 1, false, Math.max(1, Math.floor(d / 3)), -1, 0, y);
    }
  };

  /**
   * Casa aberta de um andar com laje em cima (parapeito) e escada por fora.
   * Portas: lista de lados ('n','s','e','w') com vão de 1,6 m no meio.
   * stair: lado da escada externa (sobe junto à parede) e sentido.
   */
  const openHouse = (x: number, z: number, w: number, d: number, wall: THREE.Material, doors: string[], stair: { side: 'n' | 's' | 'e' | 'w'; dir: 1 | -1 } | null) => {
    const H = 3.0, t = 0.3, door = 1.6;
    const side = (s: 'n' | 's' | 'e' | 'w') => {
      const alongX = s === 'n' || s === 's';
      const len = alongX ? w : d;
      const cx = s === 'e' ? x + w / 2 : s === 'w' ? x - w / 2 : x;
      const cz = s === 's' ? z + d / 2 : s === 'n' ? z - d / 2 : z;
      const nx = s === 'e' ? 1 : s === 'w' ? -1 : 0, nz = s === 's' ? 1 : s === 'n' ? -1 : 0;
      if (doors.includes(s)) {
        const seg = (len - door) / 2;
        for (const k of [-1, 1]) {
          const o = k * (door / 2 + seg / 2);
          b.box(alongX ? cx + o : cx, 0, alongX ? cz : cz + o, alongX ? seg : t, H, alongX ? t : seg, wall, 2.5);
        }
        b.box(cx, 2.3, cz, alongX ? door : t, H - 2.3, alongX ? t : door, wall, 2.5);
      } else {
        b.box(cx, 0, cz, alongX ? len : t, H, alongX ? t : len, wall, 2.5);
        // janela com vidro que quebra
        b.pane(cx + nx * 0.16, 1.7, cz + nz * 0.16, Math.min(1.6, len - 1), 1.0, nx, nz);
      }
    };
    (['n', 's', 'e', 'w'] as const).forEach(side);
    // laje + parapeito (1 m), com uma abertura onde a escada chega
    b.box(x, H, z, w + 0.2, 0.25, d + 0.2, m.concrete, 2);
    const P = H + 0.25, n = 11, rise = P / n, run = 0.36, off = 0.3 + 0.55; // escada afastada da parede
    const along = stair ? stair.side === 'n' || stair.side === 's' : false;
    // centro da abertura (ao longo da parede da escada) e o patamar que liga a escada à laje
    const open = stair ? (along ? x : z) + stair.dir * (n * run / 2 - 0.2 + 0.6) : 0;
    const rail = (s: 'n' | 's' | 'e' | 'w') => {
      const ax = s === 'n' || s === 's', len = (ax ? w : d) + 0.2;
      const fx = s === 'e' ? x + w / 2 : s === 'w' ? x - w / 2 : x, fz = s === 's' ? z + d / 2 : s === 'n' ? z - d / 2 : z;
      const c = ax ? fx : fz;
      const segs: [number, number][] = stair && stair.side === s ? [[c - len / 2, open - 0.65], [open + 0.65, c + len / 2]] : [[c - len / 2, c + len / 2]];
      for (const [a, bb] of segs) {
        const mid = (a + bb) / 2, l = bb - a;
        b.box(ax ? mid : fx, P, ax ? fz : mid, ax ? l : 0.2, 1, ax ? 0.2 : l, wall, 2.5);
      }
    };
    (['n', 's', 'e', 'w'] as const).forEach(rail);
    // caixa d'água azul (marco de referência e cobertura na laje)
    b.box(x - (stair?.dir ?? 1) * (w / 2 - 1.2), P, z + (stair?.side === 'n' ? d / 2 - 1.2 : -d / 2 + 1.2), 1.4, 1.1, 1.4, m.tank, 1);
    if (stair) {
      const s = stair.side;
      if (along) {
        const wz = s === 's' ? z + d / 2 : z - d / 2, nz = s === 's' ? 1 : -1, sz = wz + nz * off;
        const x0 = x - stair.dir * (n * run) / 2 - stair.dir * 0.2;
        b.stairs(x0, sz, stair.dir, 0, 1.1, n, m.concrete, 0, rise, run);
        // patamar: do fim da escada até a laje, pela abertura do parapeito
        b.box(open, P - 0.25, (sz + wz) / 2 + nz * 0.15, 1.2, 0.25, off + 0.85, m.concrete, 1);
      } else {
        const wx = s === 'e' ? x + w / 2 : x - w / 2, nx = s === 'e' ? 1 : -1, sx = wx + nx * off;
        const z0 = z - stair.dir * (n * run) / 2 - stair.dir * 0.2;
        b.stairs(sx, z0, 0, stair.dir, 1.1, n, m.concrete, 0, rise, run);
        b.box((sx + wx) / 2 + nx * 0.15, P - 0.25, open, off + 0.85, 0.25, 1.2, m.concrete, 1);
      }
    }
    // luz de dentro: mancha no chão
    b.pools.push(new THREE.Vector3(x, 0, z));
  };

  const tree = (x: number, z: number, s = 1) => {
    b.box(x, 0, z, 0.45 * s, 3.2 * s, 0.45 * s, m.bark, 1);
    // copa: 4 tufos arredondados (sem colisão, não segura tiro)
    for (let k = 0; k < 4; k++) {
      const g = new THREE.IcosahedronGeometry((1.5 - k * 0.15) * s, 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const w = 1 + Math.sin(p.getX(i) * 3.1 + k) * 0.08 + Math.cos(p.getZ(i) * 2.7 - k) * 0.08;
        p.setXYZ(i, p.getX(i) * w, p.getY(i) * 0.75 * w, p.getZ(i) * w);
      }
      const a = k * 2.1;
      g.translate(x + Math.cos(a) * 0.9 * s * (k ? 1 : 0), (3.9 + (k ? 0.1 : 0.7)) * s, z + Math.sin(a) * 0.9 * s * (k ? 1 : 0));
      g.computeVertexNormals();
      b.push(m.leaves, g);
    }
  };

  /** carro velho (cobertura): carroceria + cabine + rodas; along = comprido em X */
  const car = (x: number, z: number, along: boolean, mat: THREE.Material) => {
    const L = 4.2, W = 1.8;
    b.box(x, 0.3, z, along ? L : W, 0.75, along ? W : L, mat, 1);
    b.box(x, 1.05, z, along ? 2.2 : W - 0.15, 0.6, along ? W - 0.15 : 2.2, mat, 1);
    b.box(x, 1.12, z, along ? 2.24 : W - 0.1, 0.42, along ? W - 0.1 : 2.24, m.window, 1, false);
    for (const a of [-1.35, 1.35]) for (const c of [-0.82, 0.82])
      b.box(x + (along ? a : c), 0, z + (along ? c : a), along ? 0.62 : 0.22, 0.62, along ? 0.22 : 0.62, m.tire, 1, false);
    b.addCollider(new THREE.Box3(new THREE.Vector3(x - (along ? L : W) / 2, 0, z - (along ? W : L) / 2), new THREE.Vector3(x + (along ? L : W) / 2, 0.3, z + (along ? W : L) / 2)), 'metal');
  };

  // --- Igreja ao norte (aberta: porta grande ao sul, portas laterais)
  {
    const x = 0, z = -23, W = 14, D = 12, H = 7.5, t = 0.45;
    const zs = z + D / 2, zn = z - D / 2, xw = x - W / 2, xe = x + W / 2;
    b.box(x - 4.75, 0, zs, 4.5, H, t, walls[4], 2.5); b.box(x + 4.75, 0, zs, 4.5, H, t, walls[4], 2.5);
    b.box(x, 3.6, zs, 5, H - 3.6, t, walls[4], 2.5);
    b.box(x, 0, zn, W, H, t, walls[4], 2.5);
    for (const sx of [xw, xe]) {
      b.box(sx, 0, z - 3.5, t, H, 5, walls[4], 2.5); b.box(sx, 0, z + 4.25, t, H, 3.5, walls[4], 2.5);
      b.box(sx, 2.6, z + 1.75, t, H - 2.6, 1.5, walls[4], 2.5);
      b.pane(sx + (sx < x ? -0.25 : 0.25), 4.8, z - 3.5, 2.6, 1.6, sx < x ? -1 : 1, 0);
    }
    // telhado de duas águas (degraus de telha)
    for (let i = 0; i < 4; i++) b.box(x, H + i * 0.5, z, W + 0.8 - i * 3.6, 0.5, D + 0.8, m.tiles, 1.5, false);
    // frontão sobre a porta
    b.box(x, H, zs + 0.2, 8, 1.6, 0.3, walls[4], 2.5, false);
    // bancos (cobertura baixa)
    for (let r = 0; r < 4; r++) for (const sx of [-3.2, 3.2]) b.box(x + sx, 0, z - 3.5 + r * 2.1, 3.6, 0.9, 0.5, m.wood, 1.5);
    // altar
    b.box(x, 0, zn + 1.4, 4, 1.1, 1.2, m.concrete, 2);
    b.hangingLamp(x - 3, 4.4, z - 1, H); b.hangingLamp(x + 3, 4.4, z - 1, H);
    // torre do sino (marco alto, visível de todo o mapa)
    const tx = x - W / 2 - 2.6, tz = z + 3;
    b.box(tx, 0, tz, 4, 14, 4, walls[4], 2.5);
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
      b.box(tx + nx * 2.01, 11, tz + nz * 2.01, nz ? 1.6 : 0.04, 2.2, nx ? 1.6 : 0.04, b.m.recess, 1, false);
    b.box(tx, 14, tz, 4.6, 0.4, 4.6, m.concrete, 2, false);
    for (let i = 0; i < 3; i++) b.box(tx, 14.4 + i * 0.7, tz, 3.6 - i * 1.1, 0.7, 3.6 - i * 1.1, m.tiles, 1, false);
  }

  // --- Praça com coreto (ponto A) e árvores
  {
    const x = 0, z = 4;
    b.box(x, 0, z, 7.2, 0.4, 7.2, m.concrete, 2); // base (sobe sem pular)
    for (const sx of [-3.3, 3.3]) for (const sz of [-3.3, 3.3]) b.box(x + sx, 0.4, z + sz, 0.35, 3, 0.35, walls[4], 1);
    // guarda-corpo baixo com vão no meio de cada lado
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) for (const k of [-1, 1]) {
      const along = nz !== 0;
      const o = k * 2.1;
      b.box(x + (along ? o : nx * 3.45), 0.4, z + (along ? nz * 3.45 : o), along ? 2.2 : 0.15, 0.9, along ? 0.15 : 2.2, m.wood, 1);
    }
    b.box(x, 3.4, z, 8, 0.25, 8, m.concrete, 2, false);
    for (let i = 0; i < 3; i++) b.box(x, 3.65 + i * 0.45, z, 7.6 - i * 2.4, 0.45, 7.6 - i * 2.4, m.tiles, 1, false);
    b.hangingLamp(x, 2.6, z, 3.4);
    // bancos
    for (const [bx, bz, al] of [[-8, 4, 0], [8, 4, 0], [0, 12, 1], [-5, -4, 1], [5, -4, 1]] as const)
      b.box(x + bx, 0, bz, al ? 2 : 0.6, 0.5, al ? 0.6 : 2, m.wood, 1);
    for (const [tx, tz] of [[-7, -2], [7, -2], [-7, 11], [7, 11]]) tree(tx, tz);
    b.sandbagWall(-3, 10, 3.2, 0);
  }

  // --- Casas do oeste (x < -11)
  house(-24, -23, 12, 10, 6.5, walls[0]);
  openHouse(-22, -9, 9, 8, walls[1], ['e', 's'], { side: 'n', dir: -1 });
  house(-27.5, 4, 8, 9, 6.5, walls[2]);
  openHouse(-17.5, 6, 6, 7, walls[3], ['e', 'w'], null);
  house(-23, 19, 10, 8, 4, walls[5]);
  openHouse(-20, 28, 8, 5.4, walls[0], ['n'], null);

  // --- Casas do leste (x > 11)
  openHouse(21, -24, 9, 8, walls[3], ['w', 's'], { side: 'e', dir: 1 });
  house(25.5, -11, 11, 7, 6.5, walls[2]);
  openHouse(19, 1, 7, 8, walls[5], ['w', 'e'], { side: 'n', dir: 1 });
  house(27.5, 3, 7, 14, 4, walls[0]);
  house(24, 19, 10, 8, 6.5, walls[1]);
  openHouse(22, 28.2, 10, 5, walls[4], ['n'], null);

  // --- Sul: muro baixo do campinho, oficina (garagem aberta)
  {
    // garagem: telhado de zinco apoiado em pilares, aberta para a rua
    const x = 2, z = 24;
    for (const sx of [-5, 5]) for (const sz of [-3, 3]) b.box(x + sx, 0, z + sz, 0.3, 3.2, 0.3, metal, 1);
    b.box(x, 3.2, z, 11, 0.15, 7, b.mat(pbr(T.corrugated(17), { color: 0x9a948a, metalness: 0.5 }), 'metal'), 3, false);
    b.box(x, 0, z + 3.3, 10.4, 2.2, 0.3, walls[4], 2.5);
    car(x - 2.2, z, true, m.car);
    for (const [cx, cz, s] of [[x + 3.6, z + 1.5, 1.1], [x + 4.6, z + 1.6, 1.1], [x + 4, z - 1, 1]] as const) b.crate(cx, 0, cz, s);
    b.barrel(x + 4.2, z + 2.6, 0x8a2a1c, true); b.barrel(x - 4.6, z + 2.4, 0x1f4d7a);
    b.hangingLamp(x, 2.6, z, 3.2);
  }
  car(-6, 17, false, m.car2);
  car(11, -12, false, m.car);
  b.sandbagWall(-12, -14, 3.2, Math.PI / 2);
  b.sandbagWall(12, 14, 3.2, Math.PI / 2);
  for (const [x, z, s] of [[-13.5, -2, 1.2], [-13.5, -0.8, 1.1], [13.5, -18, 1.2], [9, 20, 1.1], [-9, -16, 1.2], [-10.2, -16.3, 1]] as const) b.crate(x, 0, z, s);
  for (const [x, z, red] of [[-14, 16, 0], [14, -6, 1], [-9, -30, 0], [10, 30.5, 1]] as const) b.barrel(x, z, red ? 0x8a2a1c : 0x3f6a3a, red === 1);

  // --- Postes com fiação (marcam as ruas)
  const posts: [number, number][] = [[-11, -16], [11, -16], [-11, 14], [11, 14], [0, 18], [-11, -1], [11, -4]];
  for (const [x, z] of posts) b.lampPost(x, z, 6.2, x < 0 ? 1 : x > 0 ? -1 : 0, x === 0 ? -1 : 0);
  const wire = (a: [number, number], c: [number, number]) => {
    const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
    const g = new THREE.BoxGeometry(0.025, 0.025, len).rotateY(Math.atan2(dx, dz)).translate((a[0] + c[0]) / 2, 6.0, (a[1] + c[1]) / 2);
    b.push(metal, g);
  };
  wire(posts[0], posts[2]); wire(posts[1], posts[3]); wire(posts[0], posts[1]); wire(posts[2], posts[4]); wire(posts[3], posts[4]);

  b.sign({ kind: 'wall', lines: [{ text: 'PADARIA AURORA', size: 96, color: '#3a2418' }, { text: 'PÃO QUENTE · 6H', size: 48, color: '#7a2a22' }], bg: '#f0d890', w: 4.6, h: 1.3, pos: [-17.5, 2.1, 9.67], rotY: 0, px: [1024, 300] });
  b.sign({ kind: 'wall', lines: [{ text: 'OFICINA DO ZÉ', size: 100, color: '#f4efe6' }], bg: '#2f4a6a', w: 4, h: 0.9, pos: [2, 2.7, 27.1], rotY: Math.PI, px: [1024, 240] });
  b.sign({ kind: 'wall', lines: [{ text: 'VILA AURORA', size: 110, color: '#f4efe6' }, { text: 'FUNDADA EM 1931', size: 46, color: '#f2b233' }], bg: '#5a2e22', w: 4.4, h: 1.4, pos: [0, 2.2, -S + 0.27], rotY: 0, px: [1024, 320] });

  const sites = [b.site('A', 0, 4, 6, 6, 0.4), b.site('B', 0, -24, 8, 6)];
  const V = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  return assemble(b, {
    id: 'vila-aurora', name: 'Vila Aurora', mood: 'Vila Aurora ao amanhecer',
    spawns: [V(-6, 28), V(-28, -14), V(28, -5.8), V(-4, -30), V(14, 22)],
    teamSpawns: { a: [V(-6, 29), V(-9, 29), V(-3, 29.5), V(9, 29), V(13, 29.5)], b: [V(-4, -30), V(4, -30), V(8, -30), V(-1, -30.5), V(12, -30)] },
    sites, bounds: new THREE.Box3(new THREE.Vector3(-S, 0, -S), new THREE.Vector3(S, 22, S)),
    lampColor: LAMP, look: VILA_LOOK,
    sky: { elevation: 7, azimuth: 82, turbidity: 6, rayleigh: 2.2, gain: 0.12, clouds: 0.45, light: { elevation: 12, azimuth: 82, color: 0xffb070, intensity: 2.6 } },
  });
}
