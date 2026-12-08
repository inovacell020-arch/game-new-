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
  const at = (x: number, y: number) => g[(((y % p) + p) % p) * p + (((x % p) + p) % p)];
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = s(x - xi), v = s(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** fbm tileable: soma de oitavas, valores ~0..1 */
export function fbm(seed: number, base: number, octaves: number) {
  const layers = Array.from({ length: octaves }, (_, i) => makeNoise(seed + i * 101, base << i));
  return (x: number, y: number) => {
    let v = 0, amp = 0.5, tot = 0;
    for (let i = 0; i < octaves; i++) {
      v += layers[i](x * (base << i), y * (base << i)) * amp;
      tot += amp; amp *= 0.5;
    }
    return v / tot;
  };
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
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = spec.height(x / size, y / size);
  const col = new Uint8ClampedArray(size * size * 4);
  const nor = new Uint8ClampedArray(size * size * 4);
  const rou = new Uint8ClampedArray(size * size * 4);
  const H = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, hv = H(x, y), u = x / size, v = y / size;
    const [r, g, b] = spec.color(u, v, hv);
    col[i] = r; col[i + 1] = g; col[i + 2] = b; col[i + 3] = 255;
    const dx = (H(x + 1, y) - H(x - 1, y)) * spec.normalStrength;
    const dy = (H(x, y + 1) - H(x, y - 1)) * spec.normalStrength;
    const l = Math.hypot(dx, dy, 1);
    nor[i] = (-dx / l * 0.5 + 0.5) * 255; nor[i + 1] = (dy / l * 0.5 + 0.5) * 255; nor[i + 2] = (1 / l * 0.5 + 0.5) * 255; nor[i + 3] = 255;
    const ro = spec.rough(u, v, hv) * 255;
    rou[i] = ro; rou[i + 1] = ro; rou[i + 2] = ro; rou[i + 3] = 255;
  }
  return { map: toTexture(col, size, true), normalMap: toTexture(nor, size, false), roughnessMap: toTexture(rou, size, false) };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const tint = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];

export function concrete(seed = 1): PBRMaps {
  const n = fbm(seed, 4, 6), stain = fbm(seed + 50, 2, 3), pit = makeNoise(seed + 9, 128);
  return build({
    size: 512, normalStrength: 6,
    height: (u, v) => n(u, v) * 0.7 + (pit(u * 128, v * 128) > 0.86 ? -0.25 : 0),
    color: (u, v, h) => tint([176, 166, 150], 0.78 + h * 0.3 - Math.max(0, stain(u, v) - 0.55) * 0.9),
    rough: (_u, _v, h) => mix(0.78, 0.95, h), 
  });
}

/** Piso de placas de concreto 2 x 2 m (4 placas por textura), com juntas e manchas. */
export function pavers(seed = 41): PBRMaps {
  const n = fbm(seed, 8, 5), stain = fbm(seed + 13, 2, 4), grit = makeNoise(seed + 5, 256);
  const slab = (u: number, v: number) => Math.floor(u * 2) + Math.floor(v * 2) * 2;
  return build({
    size: 512, normalStrength: 5,
    height: (u, v) => {
      const fu = (u * 2) % 1, fv = (v * 2) % 1;
      const seam = Math.min(fu, 1 - fu, fv, 1 - fv) < 0.012 ? 0 : 1;
      return seam * (0.7 + n(u, v) * 0.2 + grit(u * 256, v * 256) * 0.1);
    },
    color: (u, v, h) => {
      if (h < 0.1) return [70, 68, 64];
      const k = 0.9 + ((slab(u, v) * 37) % 7) / 60 + n(u, v) * 0.12 - Math.max(0, stain(u, v) - 0.55) * 0.7;
      return tint([122, 118, 110], k);
    },
    rough: (_u, _v, h) => (h < 0.1 ? 1 : 0.82 + h * 0.1),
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
  const n = fbm(seed, 8, 5), grit = makeNoise(seed + 3, 256), patch = fbm(seed + 77, 2, 3);
  return build({
    size: 512, normalStrength: 3,
    height: (u, v) => n(u, v) * 0.6 + grit(u * 256, v * 256) * 0.4,
    color: (u, v, h) => tint([96, 92, 86], 0.86 + h * 0.16 + Math.max(0, patch(u, v) - 0.55) * 0.5),
    rough: (_u, _v, h) => mix(0.85, 0.98, h),
  });
}

/** Chapa ondulada de contêiner: canais verticais + ferrugem. Cor base fica neutra (a cor vem por instância). */
export function corrugated(seed = 3): PBRMaps {
  const rust = fbm(seed, 4, 5), dirt = fbm(seed + 20, 2, 4);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const w = (u * 16) % 1;
      const ridge = w < 0.15 ? w / 0.15 : w < 0.5 ? 1 : w < 0.65 ? 1 - (w - 0.5) / 0.15 : 0;
      return ridge * 0.6 + rust(u, v) * 0.08;
    },
    color: (u, v) => {
      const r = Math.min(1, Math.max(0, rust(u, v) - 0.62) * 3);
      const d = 1 - dirt(u, v) * (0.4 + v * 0.4) * 0.3;
      return [mix(225, 150, r) * d, mix(225, 92, r) * d, mix(225, 60, r) * d];
    },
    rough: (u, v) => mix(0.5, 0.9, Math.min(1, Math.max(0, rust(u, v) - 0.58) * 3)),
  });
}

export function planks(seed = 11): PBRMaps {
  const grain = makeNoise(seed, 64), knots = fbm(seed + 5, 4, 3);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const plank = (v * 5) % 1;
      const gap = plank < 0.04 ? 0 : 1;
      return gap * (0.6 + grain(u * 4, v * 64) * 0.3);
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 5);
      const k = 0.75 + ((row * 37) % 10) / 40 + grain(u * 6, v * 90) * 0.15 - knots(u, v) * 0.1;
      return h < 0.1 ? [40, 30, 20] : tint([168, 124, 78], k);
    },
    rough: () => 0.82,
  });
}

export function blocks(seed = 21): PBRMaps {
  const n = fbm(seed, 4, 5);
  return build({
    size: 512, normalStrength: 8,
    height: (u, v) => {
      const row = Math.floor(v * 8), uu = (u * 4 + (row % 2) * 0.5) % 1, vv = (v * 8) % 1;
      const mortar = uu < 0.03 || vv < 0.06 ? 0 : 1;
      return mortar * 0.7 + n(u, v) * 0.3;
    },
    color: (u, v, h) => {
      const row = Math.floor(v * 8), col = Math.floor(u * 4 + (row % 2) * 0.5);
      const k = 0.85 + (((row * 7 + col * 13) % 9) / 60) + n(u, v) * 0.2;
      return h < 0.3 ? [128, 124, 118] : tint([172, 164, 150], k);
    },
    rough: () => 0.9,
  });
}

export function fabric(seed = 31): PBRMaps {
  const n = fbm(seed, 8, 4);
  return build({
    size: 256, normalStrength: 5,
    height: (u, v) => (Math.sin(u * 256) * Math.sin(v * 256)) * 0.15 + n(u, v) * 0.6,
    color: (_u, _v, h) => tint([170, 150, 112], 0.8 + h * 0.3),
    rough: () => 0.95,
  });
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
