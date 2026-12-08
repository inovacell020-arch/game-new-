import * as THREE from 'three';

// Texturas procedurais: nada de arquivo de imagem, tudo gerado no navegador.
// Isso deixa a demo leve (download pequeno) e 100% original.

export function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Ruído de valor 2D que se repete (tileable) no período p. */
export function makeNoise(seed: number, p: number) {
  const r = rng(seed);
  const g = new Float32Array(p * p).map(() => r());
  const pow2 = (p & (p - 1)) === 0, mask = p - 1;
  // período potência de 2 (quase sempre): índice com "&" em vez de dois restos de divisão
  if (pow2) return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let u = x - xi, v = y - yi;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const x0 = xi & mask, x1 = (xi + 1) & mask, y0 = (yi & mask) * p, y1 = ((yi + 1) & mask) * p;
    const a = g[y0 + x0], b = g[y0 + x1], c = g[y1 + x0], d = g[y1 + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const at = (x: number, y: number) => g[(((y % p) + p) % p) * p + (((x % p) + p) % p)];
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = s(x - xi), v = s(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/**
 * Guarda o último resultado: a cor, a altura e a aspereza de um pixel pedem o
 * mesmo ruído no mesmo (u,v) em seguida, e assim ele é calculado uma vez só.
 */
function memo<R>(fn: (x: number, y: number) => R): (x: number, y: number) => R {
  let lx = NaN, ly = NaN, lr: R;
  return (x, y) => (x === lx && y === ly ? lr : ((lx = x), (ly = y), (lr = fn(x, y))));
}

/** fbm tileable: soma de oitavas, valores ~0..1 */
export function fbm(seed: number, base: number, octaves: number) {
  const layers = Array.from({ length: octaves }, (_, i) => makeNoise(seed + i * 101, base << i));
  return memo((x: number, y: number) => {
    let v = 0, amp = 0.5, tot = 0;
    for (let i = 0; i < octaves; i++) {
      v += layers[i](x * (base << i), y * (base << i)) * amp;
      tot += amp; amp *= 0.5;
    }
    return v / tot;
  });
}

export interface PBRMaps { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }

export interface Spec {
  size: number;
  /** altura 0..1 em (u,v) 0..1 */
  height: (u: number, v: number) => number;
  /** cor sRGB 0..255 a partir da altura e posição */
  color: (u: number, v: number, h: number) => [number, number, number];
  rough: (u: number, v: number, h: number) => number;
  normalStrength: number;
}

function toTexture(data: Uint8ClampedArray, size: number, srgb: boolean) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export function build(spec: Spec): PBRMaps {
  const { size } = spec;
  const h = new Float32Array(size * size);
  const col = new Uint8ClampedArray(size * size * 4);
  const nor = new Uint8ClampedArray(size * size * 4);
  const rou = new Uint8ClampedArray(size * size * 4);
  // 1ª passada: altura, cor e aspereza do mesmo pixel em seguida (o ruído é reaproveitado)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, i = k * 4, u = x / size, v = y / size;
    const hv = (h[k] = spec.height(u, v));
    const [r, g, b] = spec.color(u, v, hv);
    col[i] = r; col[i + 1] = g; col[i + 2] = b; col[i + 3] = 255;
    const ro = spec.rough(u, v, hv) * 255;
    rou[i] = ro; rou[i + 1] = ro; rou[i + 2] = ro; rou[i + 3] = 255;
  }
  // 2ª passada: normal a partir dos vizinhos
  const H = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const dx = (H(x + 1, y) - H(x - 1, y)) * spec.normalStrength;
    const dy = (H(x, y + 1) - H(x, y - 1)) * spec.normalStrength;
    const l = Math.hypot(dx, dy, 1);
    nor[i] = (-dx / l * 0.5 + 0.5) * 255; nor[i + 1] = (dy / l * 0.5 + 0.5) * 255; nor[i + 2] = (1 / l * 0.5 + 0.5) * 255; nor[i + 3] = 255;
  }
  return { map: toTexture(col, size, true), normalMap: toTexture(nor, size, false), roughnessMap: toTexture(rou, size, false) };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const tint = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];
const lerpC = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
type RGB = [number, number, number];

/**
 * Células de Voronoi que se repetem (tileable) no período p: devolve a
 * distância à borda mais próxima entre duas células (0 = em cima da borda).
 * Serve para rachaduras, pedras e lascas.
 */
export function cells(seed: number, p: number) {
  const r = rng(seed);
  const pts = new Float32Array(p * p * 2).map(() => r());
  const id = new Float32Array(p * p).map(() => r());
  const out = { edge: 0, id: 0 }; // reaproveitado (sem lixo para o coletor)
  return memo((u: number, v: number) => {
    const x = u * p, y = v * p, xi = Math.floor(x), yi = Math.floor(y);
    let d1 = 9, d2 = 9, cid = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const k = (((cy % p) + p) % p) * p + (((cx % p) + p) % p);
      const dx = cx + pts[k * 2] - x, dy = cy + pts[k * 2 + 1] - y;
      const d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; cid = id[k]; } else if (d < d2) d2 = d;
    }
    out.edge = Math.sqrt(d2) - Math.sqrt(d1); out.id = cid;
    return out;
  });
}

/** Rachaduras finas e tortas (0 = nada, 1 = no meio da trinca). */
function cracks(seed: number, p: number, width = 0.035) {
  const c = cells(seed, p), warp = fbm(seed + 3, 4, 3), mask = fbm(seed + 8, 2, 3);
  return memo((u: number, v: number) => {
    const wu = u + (warp(u, v) - 0.5) * 0.06, wv = v + (warp(v, u) - 0.5) * 0.06;
    const e = c(((wu % 1) + 1) % 1, ((wv % 1) + 1) % 1).edge;
    return (1 - sstep(0, width, e)) * sstep(0.55, 0.68, mask(u, v)) * 0.7;
  });
}

/** Escorridos de sujeira/água: listras verticais que escurecem de cima para baixo. */
function streaks(seed: number) {
  const col = makeNoise(seed, 32), len = makeNoise(seed + 1, 32), blot = fbm(seed + 2, 2, 3), soft = fbm(seed + 5, 4, 3);
  return memo((u: number, v: number) => {
    // poucas listras largas e suaves, mais fortes perto do topo (de onde a água escorre)
    const s = col(u * 32, 0.5) * 0.7 + soft(u, 0.3) * 0.3;
    const fall = sstep(0.62, 0.9, s) * (1 - sstep(len(u * 32, 3.5) * 0.8, 1, 1 - v));
    return clamp01(fall * 0.55 + Math.max(0, blot(u, v) - 0.62) * 1.1);
  });
}

/** Concreto: poros, manchas, escorridos de chuva e rachaduras. */
export function concrete(seed = 1): PBRMaps {
  const n = fbm(seed, 4, 6), stain = fbm(seed + 50, 2, 4), pit = makeNoise(seed + 9, 256), crack = cracks(seed + 4, 5), drip = streaks(seed + 6);
  const fine = makeNoise(seed + 13, 128);
  return build({
    size: 512, normalStrength: 6,
    height: (u, v) => n(u, v) * 0.6 + fine(u * 128, v * 128) * 0.12 + (pit(u * 256, v * 256) > 0.88 ? -0.22 : 0) - crack(u, v) * 0.35,
    color: (u, v, h) => {
      const base: RGB = lerpC([178, 170, 156], [150, 146, 138], stain(u, v));
      const k = 0.78 + h * 0.3 - Math.max(0, stain(u, v) - 0.55) * 0.9 - drip(u, v) * 0.28 - crack(u, v) * 0.45;
      return tint(base, k);
    },
    rough: (u, v, h) => mix(0.76, 0.95, h) - drip(u, v) * 0.15,
  });
}

/** Piso de placas de concreto 2 x 2 m (4 placas por textura), com juntas, óleo, trincas e cascalho. */
export function pavers(seed = 41): PBRMaps {
  const n = fbm(seed, 8, 5), stain = fbm(seed + 13, 2, 4), grit = makeNoise(seed + 5, 256), oil = fbm(seed + 21, 3, 4);
  const crack = cracks(seed + 7, 6, 0.03), pebble = cells(seed + 9, 48);
  const slab = (u: number, v: number) => Math.floor(u * 2) + Math.floor(v * 2) * 2;
  return build({
    size: 512, normalStrength: 5,
    height: (u, v) => {
      const fu = (u * 2) % 1, fv = (v * 2) % 1;
      const edge = Math.min(fu, 1 - fu, fv, 1 - fv);
      const seam = sstep(0.006, 0.018, edge); // borda chanfrada
      const peb = pebble(u, v);
      return seam * (0.7 + n(u, v) * 0.18 + grit(u * 256, v * 256) * 0.08 - crack(u, v) * 0.3) + (1 - seam) * (peb.edge > 0.12 ? 0.18 : 0.05);
    },
    color: (u, v, h) => {
      if (h < 0.22) return tint([64, 62, 58], 0.8 + h * 1.5);
      const k = 0.9 + ((slab(u, v) * 37) % 7) / 60 + n(u, v) * 0.12 - Math.max(0, stain(u, v) - 0.55) * 0.7 - crack(u, v) * 0.5;
      const o = sstep(0.62, 0.78, oil(u, v)) * 0.55; // manchas de óleo
      return lerpC(tint([124, 119, 110], k), [38, 36, 34], o);
    },
    rough: (u, v, h) => (h < 0.22 ? 1 : 0.84 + h * 0.08 - sstep(0.62, 0.78, oil(u, v)) * 0.4),
  });
}

/** Sombra de contato suave (retângulo com borda esfumada), canal verde = alfa. */
export function softRect(size = 64): THREE.DataTexture {
  const d = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const ex = Math.min(x, size - 1 - x) / (size * 0.5), ey = Math.min(y, size - 1 - y) / (size * 0.5);
    const e = Math.min(ex, ey);
    const a = Math.min(1, e / 0.45);
    const i = (y * size + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = a * a * (3 - 2 * a) * 255; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function asphalt(seed = 7): PBRMaps {
  const n = fbm(seed, 8, 5), grit = makeNoise(seed + 3, 256), patch = fbm(seed + 77, 2, 3), crack = cracks(seed + 4, 4, 0.025);
  return build({
    size: 512, normalStrength: 3,
    height: (u, v) => n(u, v) * 0.5 + grit(u * 256, v * 256) * 0.4 - crack(u, v) * 0.4,
    color: (u, v, h) => tint([92, 89, 84], 0.82 + h * 0.2 + Math.max(0, patch(u, v) - 0.55) * 0.5 - crack(u, v) * 0.5),
    rough: (_u, _v, h) => mix(0.85, 0.98, h),
  });
}

/** Chapa ondulada de contêiner: canais verticais, ferrugem que escorre dos rebites e tinta descascada. Cor base neutra (a cor vem por instância). */
export function corrugated(seed = 3): PBRMaps {
  const rust = fbm(seed, 4, 5), dirt = fbm(seed + 20, 2, 4), drip = streaks(seed + 5), chip = fbm(seed + 9, 16, 3), dent = fbm(seed + 31, 2, 3);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const w = (u * 16) % 1;
      const ridge = w < 0.15 ? w / 0.15 : w < 0.5 ? 1 : w < 0.65 ? 1 - (w - 0.5) / 0.15 : 0;
      return ridge * 0.6 + rust(u, v) * 0.08 + (dent(u, v) - 0.5) * 0.15;
    },
    color: (u, v) => {
      const r = clamp01(Math.max(0, rust(u, v) - 0.62) * 3 + drip(u, v) * 0.7 * sstep(0.4, 0.6, rust(u * 0.5, v)));
      const c = sstep(0.68, 0.72, chip(u, v)); // tinta lascada: metal escuro aparece
      const d = 1 - dirt(u, v) * (0.4 + (1 - v) * 0.4) * 0.35;
      const base = lerpC([226, 226, 226], [150, 90, 58], r);
      return tint(lerpC(base, [95, 85, 78], c), d);
    },
    rough: (u, v) => mix(0.5, 0.92, clamp01(Math.max(0, rust(u, v) - 0.58) * 3 + drip(u, v) * 0.5)),
  });
}

export function planks(seed = 11): PBRMaps {
  const grain = makeNoise(seed, 64), knots = fbm(seed + 5, 4, 3), ring = fbm(seed + 7, 4, 4), wear = fbm(seed + 2, 3, 4);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const plank = (v * 5) % 1;
      const gap = sstep(0.02, 0.05, plank) * sstep(0.0, 0.03, 1 - plank);
      const r = Math.sin((v * 5 + ring(u, v) * 1.5) * 40) * 0.5 + 0.5;
      return gap * (0.6 + grain(u * 4, v * 64) * 0.2 + r * 0.1);
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 5);
      const r = Math.sin((v * 5 + ring(u, v) * 1.5) * 40) * 0.5 + 0.5;
      const k = 0.72 + ((row * 37) % 10) / 40 + grain(u * 6, v * 90) * 0.12 + r * 0.08 - knots(u, v) * 0.12;
      const grey = sstep(0.5, 0.75, wear(u, v)) * 0.45; // madeira velha acinzentada
      return h < 0.1 ? [34, 26, 18] : lerpC(tint([168, 124, 78], k), tint([128, 120, 108], k), grey);
    },
    rough: (u, v) => 0.78 + sstep(0.5, 0.75, wear(u, v)) * 0.15,
  });
}

/** Blocos de concreto com argamassa, lascas nos cantos e eflorescência (manchas brancas). */
export function blocks(seed = 21): PBRMaps {
  const n = fbm(seed, 4, 5), chip = fbm(seed + 3, 16, 3), drip = streaks(seed + 4), salt = fbm(seed + 6, 4, 4);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const row = Math.floor(v * 8), uu = (u * 4 + (row % 2) * 0.5) % 1, vv = (v * 8) % 1;
      const e = Math.min(uu * 2, (1 - uu) * 2, vv, 1 - vv); // distância à argamassa (em blocos)
      const mortar = sstep(0.03, 0.09 + chip(u, v) * 0.05, e);
      return mortar * 0.7 + n(u, v) * 0.3;
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 8), col = Math.floor(u * 4 + (row % 2) * 0.5);
      const k = 0.85 + (((row * 7 + col * 13) % 9) / 60) + n(u, v) * 0.2 - drip(u, v) * 0.25;
      const c: RGB = h < 0.3 ? [118, 114, 108] : tint([172, 164, 150], k);
      return lerpC(c, [205, 205, 196], sstep(0.66, 0.8, salt(u, v)) * 0.5);
    },
    rough: () => 0.9,
  });
}

export function fabric(seed = 31): PBRMaps {
  const n = fbm(seed, 8, 4), dirt = fbm(seed + 4, 2, 3);
  return build({
    size: 256, normalStrength: 5,
    height: (u, v) => (Math.sin(u * 256) * Math.sin(v * 256)) * 0.15 + n(u, v) * 0.6,
    color: (u, v, h) => tint(lerpC([170, 150, 112], [120, 104, 80], dirt(u, v)), 0.8 + h * 0.3),
    rough: () => 0.95,
  });
}

/** Reboco pintado (cor sRGB) descascando: aparece o tijolo por baixo. Para casas da vila. */
export function plaster(paint: RGB, seed = 51): PBRMaps {
  const n = fbm(seed, 4, 6), peel = fbm(seed + 2, 3, 5), drip = streaks(seed + 3), fine = makeNoise(seed + 4, 128), crack = cracks(seed + 5, 4, 0.025);
  const brick = (u: number, v: number) => {
    const row = Math.floor(v * 16), uu = (u * 8 + (row % 2) * 0.5) % 1, vv = (v * 16) % 1;
    return uu < 0.06 || vv < 0.12 ? 0 : 1;
  };
  return build({
    size: 512, normalStrength: 6,
    height: (u, v) => {
      const p = sstep(0.6, 0.64, peel(u, v));
      return (1 - p) * (0.75 + n(u, v) * 0.15 + fine(u * 128, v * 128) * 0.06 - crack(u, v) * 0.3) + p * (0.3 + brick(u, v) * 0.15);
    },
    color: (u, v) => {
      const p = sstep(0.6, 0.64, peel(u, v));
      const wall = tint(paint, 0.82 + n(u, v) * 0.3 - drip(u, v) * 0.3 - crack(u, v) * 0.4);
      const under: RGB = brick(u, v) ? tint([150, 82, 58], 0.8 + fine(u * 64, v * 64) * 0.3) : [140, 132, 120];
      return lerpC(lerpC(wall, [200, 190, 170], sstep(0.5, 0.6, peel(u, v)) * 0.25), under, p);
    },
    rough: (u, v) => 0.88 - drip(u, v) * 0.1,
  });
}

/** Tijolo aparente vermelho com argamassa clara. */
export function bricks(seed = 61): PBRMaps {
  const n = fbm(seed, 8, 4), soot = fbm(seed + 2, 2, 4), chip = fbm(seed + 3, 16, 3), drip = streaks(seed + 4);
  return build({
    size: 512, normalStrength: 7,
    height: (u, v) => {
      const row = Math.floor(v * 16), uu = (u * 8 + (row % 2) * 0.5) % 1, vv = (v * 16) % 1;
      const e = Math.min(uu * 2, (1 - uu) * 2, vv, 1 - vv);
      return sstep(0.05, 0.12 + chip(u, v) * 0.08, e) * (0.75 + n(u, v) * 0.25);
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 16), col = Math.floor(u * 8 + (row % 2) * 0.5);
      const hue = ((row * 13 + col * 7) % 11) / 11;
      const b = lerpC([146, 66, 44], [112, 58, 42], hue);
      const c: RGB = h < 0.25 ? [150, 142, 128] : tint(b, 0.8 + n(u, v) * 0.35);
      return tint(c, 1 - Math.max(0, soot(u, v) - 0.5) * 1.2 - drip(u, v) * 0.25);
    },
    rough: () => 0.9,
  });
}

/** Telhas de barro (fileiras onduladas). */
export function roofTiles(seed = 71): PBRMaps {
  const n = fbm(seed, 4, 4), moss = fbm(seed + 2, 3, 5), cut = makeNoise(seed + 5, 64);
  return build({
    size: 256, normalStrength: 8,
    height: (u, v) => {
      const row = Math.floor(v * 6), w = (u * 6 + (row % 2) * 0.5) % 1, vv = (v * 6) % 1;
      return Math.sin(w * Math.PI) * 0.6 * (0.5 + vv * 0.5) + n(u, v) * 0.1;
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 6), col = Math.floor(u * 6 + (row % 2) * 0.5);
      const k = 0.7 + ((row * 5 + col * 3) % 7) / 25 + h * 0.4 + (cut(col, row) - 0.5) * 0.2;
      return lerpC(tint([164, 84, 52], k), [70, 78, 50], sstep(0.6, 0.75, moss(u, v)) * 0.7);
    },
    rough: () => 0.85,
  });
}

/** Pedra portuguesa/paralelepípedo: pedras irregulares com junta de terra. */
export function cobbles(seed = 81): PBRMaps {
  const c = cells(seed, 14), n = fbm(seed + 1, 8, 4), wet = fbm(seed + 2, 2, 3);
  return build({
    size: 512, normalStrength: 7,
    height: (u, v) => {
      const k = c(u, v);
      return sstep(0.02, 0.14, k.edge) * (0.7 + n(u, v) * 0.2 + k.id * 0.1);
    },
    color: (u, v, h) => {
      const k = c(u, v);
      if (h < 0.12) return [58, 52, 44];
      return tint(lerpC([150, 144, 134], [112, 106, 98], k.id), 0.8 + n(u, v) * 0.35 - sstep(0.55, 0.75, wet(u, v)) * 0.25);
    },
    rough: (u, v, h) => (h < 0.12 ? 1 : 0.78 - sstep(0.55, 0.75, wet(u, v)) * 0.35),
  });
}

/** Ladrilho hidráulico gasto (piso de feira): quadrados em xadrez com desenho simples. a e b = cores sRGB. */
export function tiles(a: RGB, b: RGB, seed = 91): PBRMaps {
  const n = fbm(seed, 4, 5), wear = fbm(seed + 1, 3, 5), dirt = fbm(seed + 2, 2, 3), crack = cracks(seed + 3, 4, 0.02);
  return build({
    size: 512, normalStrength: 4,
    height: (u, v) => {
      const fu = (u * 4) % 1, fv = (v * 4) % 1;
      const grout = sstep(0.01, 0.03, Math.min(fu, 1 - fu, fv, 1 - fv));
      return grout * (0.8 + n(u, v) * 0.1 - crack(u, v) * 0.3);
    },
    color: (u, v, h) => {
      if (h < 0.3) return [72, 68, 62];
      const tu = Math.floor(u * 4), tv = Math.floor(v * 4);
      const fu = (u * 4) % 1 - 0.5, fv = (v * 4) % 1 - 0.5;
      const diamond = Math.abs(fu) + Math.abs(fv) < 0.32 ? 1 : 0;
      const ring = Math.abs(Math.hypot(fu, fv) - 0.36) < 0.035 ? 1 : 0;
      let c: RGB = (tu + tv) % 2 ? a : b;
      if (diamond) c = (tu + tv) % 2 ? b : a;
      if (ring) c = [196, 186, 164];
      const w = sstep(0.55, 0.8, wear(u, v)) * 0.5;
      return tint(lerpC(c, [150, 140, 122], w), 0.85 + n(u, v) * 0.2 - dirt(u, v) * 0.2 - crack(u, v) * 0.4);
    },
    rough: (u, v, h) => (h < 0.3 ? 1 : 0.45 + sstep(0.55, 0.8, wear(u, v)) * 0.4),
  });
}

/** Chapa de piso antiderrapante (losangos) com ferrugem: passarelas e pisos industriais. */
export function treadPlate(seed = 101): PBRMaps {
  const rust = fbm(seed, 4, 5), dirt = fbm(seed + 1, 2, 4), scratch = makeNoise(seed + 2, 256);
  return build({
    size: 256, normalStrength: 10,
    height: (u, v) => {
      const gu = u * 16, gv = v * 16, row = Math.floor(gv);
      const fu = (gu + (row % 2) * 0.5) % 1 - 0.5, fv = gv % 1 - 0.5;
      const ang = row % 2 ? 0.8 : -0.8;
      const x = fu * Math.cos(ang) - fv * Math.sin(ang), y = fu * Math.sin(ang) + fv * Math.cos(ang);
      const bump = 1 - sstep(0.05, 0.09, Math.abs(y)) ;
      return bump * (1 - sstep(0.28, 0.34, Math.abs(x))) * 0.5 + rust(u, v) * 0.1;
    },
    color: (u, v) => {
      const r = sstep(0.55, 0.75, rust(u, v));
      return tint(lerpC([120, 122, 124], [118, 70, 42], r), 0.8 + scratch(u * 256, v * 8) * 0.2 - dirt(u, v) * 0.3);
    },
    rough: (u, v) => mix(0.42, 0.9, sstep(0.55, 0.75, rust(u, v))),
  });
}

/** Metal pintado industrial (tanques, turbinas, tubos): tinta gasta com ferrugem nas bordas e escorridos. */
export function paintedMetal(paint: RGB, seed = 111): PBRMaps {
  const rust = fbm(seed, 4, 6), chip = fbm(seed + 1, 12, 3), drip = streaks(seed + 2), panel = makeNoise(seed + 3, 8);
  return build({
    size: 512, normalStrength: 5,
    height: (u, v) => {
      const fu = (u * 2) % 1, fv = (v * 2) % 1;
      const seam = sstep(0.004, 0.012, Math.min(fu, 1 - fu, fv, 1 - fv));
      const bolt = (Math.hypot(((u * 16) % 1) - 0.5, (fv * 8 % 1) - 0.5) < 0.12 && (fu < 0.04 || fu > 0.96)) ? 0.3 : 0;
      return seam * 0.6 + bolt + (panel(u * 8, v * 8) - 0.5) * 0.04;
    },
    color: (u, v) => {
      const r = clamp01(sstep(0.6, 0.78, rust(u, v)) + drip(u, v) * 0.6);
      const c = sstep(0.7, 0.74, chip(u, v));
      return lerpC(lerpC(tint(paint, 0.85 + panel(u * 8, v * 8) * 0.15), [70, 66, 62], c), [112, 62, 36], r * 0.85);
    },
    rough: (u, v) => mix(0.55, 0.92, sstep(0.6, 0.78, rust(u, v))),
  });
}

/** Cobertura de laje (manta asfáltica com cascalho) para os telhados. */
export function tarRoof(seed = 121): PBRMaps {
  const n = fbm(seed, 8, 5), grav = cells(seed + 1, 64), puddle = fbm(seed + 2, 2, 4), seam = makeNoise(seed + 3, 4);
  return build({
    size: 512, normalStrength: 6,
    height: (u, v) => {
      const g = grav(u, v);
      const s = Math.abs(((v * 3 + seam(u * 4, 0) * 0.05) % 1) - 0.02) < 0.01 ? 0.3 : 0;
      return (g.edge > 0.08 ? 0.35 + g.id * 0.2 : 0.1) + n(u, v) * 0.2 + s - sstep(0.6, 0.7, puddle(u, v)) * 0.3;
    },
    color: (u, v) => {
      const g = grav(u, v);
      const pd = sstep(0.6, 0.7, puddle(u, v));
      const c: RGB = g.edge > 0.08 ? tint([96, 94, 90], 0.7 + g.id * 0.5) : [44, 42, 40];
      return tint(c, (0.85 + n(u, v) * 0.25) * (1 - pd * 0.55));
    },
    // poças: quase espelho (reflete as luzes da cidade)
    rough: (u, v) => mix(0.92, 0.08, sstep(0.6, 0.7, puddle(u, v))),
  });
}

/** Terra batida com pedrinhas (ruas da vila, chão da usina). */
export function dirt(seed = 131): PBRMaps {
  const n = fbm(seed, 4, 6), peb = cells(seed + 1, 40), tracks = fbm(seed + 2, 2, 4), dry = fbm(seed + 3, 8, 3);
  return build({
    size: 512, normalStrength: 6,
    height: (u, v) => {
      const p = peb(u, v);
      return n(u, v) * 0.5 + (p.edge > 0.25 && p.id > 0.7 ? 0.35 : 0) - sstep(0.55, 0.7, tracks(u, v)) * 0.15;
    },
    color: (u, v, h) => {
      const p = peb(u, v);
      if (p.edge > 0.25 && p.id > 0.7) return tint([130, 124, 112], 0.8 + p.id * 0.3);
      return tint(lerpC([112, 92, 70], [140, 122, 96], dry(u, v)), 0.75 + h * 0.4);
    },
    rough: () => 0.95,
  });
}

/** Grade (alfa) de tela de alambrado: preto = vazado. Para cercas sem custo de geometria. */
export function chainLink(size = 128): THREE.DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = ((x + y) % 32), b = ((x - y + 1024) % 32);
    const on = a < 3 || b < 3 ? 255 : 0;
    const i = (y * size + x) * 4; d[i] = d[i + 1] = d[i + 2] = on; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Fachada de prédio à noite: grade de janelas, algumas acesas (para emissiveMap). 8 x 16 janelas por textura. */
export function windowsTexture(seed = 141, lit = 0.28): THREE.DataTexture {
  const r = rng(seed), W = 128, H = 256;
  const d = new Uint8Array(W * H * 4);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
    if (r() > lit) continue;
    const warm = r() < 0.7, k = 0.35 + r() * 0.65;
    const col = warm ? [255, 190 + r() * 40, 110 + r() * 50] : [160, 200, 255];
    for (let py = y * 16 + 4; py < y * 16 + 13; py++) for (let px = x * 16 + 3; px < x * 16 + 13; px++) {
      const i = (py * W + px) * 4; d[i] = col[0] * k; d[i + 1] = col[1] * k; d[i + 2] = col[2] * k;
    }
  }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Furo de bala com borda queimada, com alfa. */
export function bulletHole(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 2, 64, 64, 60);
  grd.addColorStop(0, 'rgba(10,8,6,1)'); grd.addColorStop(0.18, 'rgba(25,20,16,0.95)');
  grd.addColorStop(0.35, 'rgba(60,52,44,0.55)'); grd.addColorStop(1, 'rgba(60,52,44,0)');
  g.fillStyle = grd; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(20,16,12,0.6)'; g.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4, r = 18 + Math.random() * 22;
    g.beginPath(); g.moveTo(64 + Math.cos(a) * 9, 64 + Math.sin(a) * 9); g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Clarão do cano: estrela aditiva. */
export function flashTexture(): THREE.CanvasTexture {
  // estrela de 6 pontas (3 longas, 3 curtas): núcleo branco-quente, borda laranja
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.translate(128, 128);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    const len = i % 2 ? 78 : 124, w = i % 2 ? 11 : 15;
    const grd = g.createLinearGradient(0, 0, len, 0);
    grd.addColorStop(0, 'rgba(255,244,208,1)'); grd.addColorStop(0.35, 'rgba(255,190,90,0.9)'); grd.addColorStop(1, 'rgba(255,160,64,0)');
    g.fillStyle = grd; g.beginPath(); g.moveTo(0, -w); g.lineTo(len, 0); g.lineTo(0, w); g.fill();
  }
  const core = g.createRadialGradient(0, 0, 0, 0, 0, 58);
  core.addColorStop(0, 'rgba(255,255,244,1)'); core.addColorStop(0.4, 'rgba(255,244,208,0.85)'); core.addColorStop(1, 'rgba(255,160,64,0)');
  g.fillStyle = core; g.beginPath(); g.arc(0, 0, 58, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
