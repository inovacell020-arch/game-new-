// Miniaturas dos mapas desenhadas por código (SVG): leves, sem imagens externas
// e 100% originais. Provisórias até existirem capturas reais de cada mapa.

import type { GameMap, ThumbShape } from './data';

const W = 320, H = 180, BASE = 140;
let uid = 0;

function silhouette(shape: ThumbShape, c: string, a: string): string {
  switch (shape) {
    case 'docks': {
      // pilhas de contêineres e um guindaste
      const boxes = [[20, 2], [70, 3], [120, 1], [200, 2], [250, 3]].map(([x, n]) =>
        Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${BASE - 22 * (i + 1)}" width="46" height="21" fill="${i % 2 ? a : c}" opacity="${i % 2 ? 0.75 : 1}"/>`).join('')).join('');
      return `${boxes}<path d="M160 ${BASE} V40 h70 v6 h-62 V${BASE}z M226 46 v30" stroke="${c}" stroke-width="3" fill="${c}"/>`;
    }
    case 'town':
      return [0, 1, 2, 3, 4, 5].map((i) => {
        const x = 10 + i * 52, y = BASE - 34 - (i % 3) * 14 - i * 4;
        return `<rect x="${x}" y="${y}" width="44" height="${BASE - y}" fill="${c}"/><path d="M${x - 3} ${y} L${x + 22} ${y - 16} L${x + 47} ${y}z" fill="${a}"/><rect x="${x + 16}" y="${y + 12}" width="10" height="10" fill="#f2c27a" opacity=".55"/>`;
      }).join('');
    case 'plant':
      return `<rect x="30" y="50" width="16" height="90" fill="${c}"/><rect x="58" y="30" width="16" height="110" fill="${c}"/>
        <rect x="100" y="80" width="120" height="60" fill="${c}"/><circle cx="250" cy="105" r="35" fill="${c}"/>
        <path d="M20 95 H300" stroke="${a}" stroke-width="3"/><rect x="120" y="96" width="80" height="6" fill="${a}" opacity=".8"/>`;
    case 'market':
      return [0, 1, 2, 3, 4].map((i) => {
        const x = 8 + i * 62;
        return `<path d="M${x} ${BASE} V86 Q${x + 29} 54 ${x + 58} 86 V${BASE}z" fill="${c}"/><path d="M${x} 88 Q${x + 29} 58 ${x + 58} 88" stroke="${a}" stroke-width="4" fill="none"/>`;
      }).join('');
    case 'roof':
      return `<circle cx="262" cy="36" r="14" fill="#e8e3d0" opacity=".85"/>
        <rect x="0" y="80" width="110" height="60" fill="${c}"/><rect x="190" y="66" width="130" height="74" fill="${c}"/>
        <path d="M110 92 H190" stroke="${a}" stroke-width="4"/><path d="M110 98 H190" stroke="${a}" stroke-width="1.5" opacity=".6"/>
        ${[20, 50, 220, 260, 290].map((x) => `<rect x="${x}" y="${x < 150 ? 96 : 84}" width="8" height="8" fill="${a}" opacity=".7"/>`).join('')}`;
  }
}

/** SVG completo do mapa (dados internos e constantes, não vem do usuário). */
export function mapThumbSvg(map: GameMap): string {
  // id único por SVG: ids repetidos quebram o gradiente quando o primeiro SVG está escondido
  const t = map.thumb, gid = `sky-${map.id}-${++uid}`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.sky[0]}"/><stop offset="1" stop-color="${t.sky[1]}"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#${gid})"/>
    ${silhouette(t.shape, '#0c0d0f', t.accent)}
    <rect y="${BASE}" width="${W}" height="${H - BASE}" fill="${t.ground}"/>
    <rect y="${BASE}" width="${W}" height="2" fill="${t.accent}" opacity=".5"/>
  </svg>`;
}
