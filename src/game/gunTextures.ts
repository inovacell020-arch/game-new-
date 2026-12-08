import { build, fbm, makeNoise, rng, type PBRMaps } from '../world/textures';

// Texturas procedurais das armas (geradas no navegador, nenhuma imagem baixada).
// Quase brancas: a cor vem do material (aço escuro, polímero oliva, areia...),
// a textura só dá o desgaste, arranhões, granulado e veio da madeira.
// Geradas uma vez só (na primeira arma montada) e divididas por todas.

const SIZE = 256;

/** riscos finos e compridos, quase todos na direção do cano (eixo u) */
function scratches(seed: number, count: number) {
  const r = rng(seed), buf = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < count; i++) {
    let x = r() * SIZE, y = r() * SIZE;
    const ang = (r() - 0.5) * (r() < 0.8 ? 0.35 : 3), len = 6 + r() * 40, depth = 0.4 + r() * 0.6;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    for (let s = 0; s < len; s++, x += dx, y += dy) {
      const xi = ((Math.round(x) % SIZE) + SIZE) % SIZE, yi = ((Math.round(y) % SIZE) + SIZE) % SIZE;
      buf[yi * SIZE + xi] = Math.max(buf[yi * SIZE + xi], depth * (1 - s / len * 0.6));
    }
  }
  return (u: number, v: number) => buf[Math.floor(v * SIZE) * SIZE + Math.floor(u * SIZE)];
}

let cache: { metal: PBRMaps; poly: PBRMaps; wood: PBRMaps } | null = null;

export function gunTextures() {
  if (cache) return cache;
  // aço: escovado no comprimento, manchas de uso e arranhões que brilham mais
  const brush = makeNoise(3, 256), mott = fbm(5, 4, 4), sc = scratches(9, 90);
  const metal = build({
    size: SIZE, normalStrength: 2.2,
    height: (u, v) => brush(u * 8, v * 256) * 0.25 + mott(u, v) * 0.3 - sc(u, v) * 0.5,
    color: (u, v) => { const k = 205 + mott(u, v) * 40 + sc(u, v) * 50; return [k, k, k]; },
    rough: (u, v) => 0.42 + mott(u, v) * 0.22 - sc(u, v) * 0.2,
  });
  // polímero: granulado fino (textura de empunhadura) e manchas de mão
  const grain = makeNoise(17, 128), smear = fbm(19, 2, 3);
  const poly = build({
    size: SIZE, normalStrength: 3.5,
    height: (u, v) => grain(u * 128, v * 128) * 0.6 + smear(u, v) * 0.2,
    color: (u, v) => { const k = 222 + smear(u, v) * 30 - grain(u * 128, v * 128) * 14; return [k, k, k]; },
    rough: (u, v) => 0.68 + grain(u * 128, v * 128) * 0.16 - smear(u, v) * 0.12,
  });
  // madeira: veios ao longo do comprimento, com nós suaves e verniz gasto
  const wob = fbm(23, 4, 4), fine = makeNoise(29, 64), wear = fbm(31, 2, 3);
  const wood = build({
    size: SIZE, normalStrength: 3,
    height: (u, v) => fine(u * 3, v * 96) * 0.4 + Math.sin((v + wob(u, v) * 0.06) * 160) * 0.12,
    color: (u, v) => {
      const ring = 0.5 + 0.5 * Math.sin((v + wob(u, v) * 0.07) * 140);
      const k = 0.62 + ring * 0.16 + fine(u * 3, v * 128) * 0.16 - wear(u, v) * 0.14;
      return [118 * k, 70 * k, 40 * k];
    },
    rough: (u, v) => 0.5 + wear(u, v) * 0.25,
  });
  cache = { metal, poly, wood };
  return cache;
}
