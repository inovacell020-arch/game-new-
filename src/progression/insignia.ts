// Insígnias desenhadas pelo código (SVG), arte própria do Strike Force BR.
// Cada grupo de patentes tem um emblema e uma cor; a posição dentro do grupo vira "pinos" embaixo.
// Saída é SVG em texto feito só com dados constantes e números: seguro para innerHTML.

import { RANKS, type Rank, type Tier } from './ranks';

interface Look { a: string; b: string; edge: string; mark: string }

const LOOKS: Record<Tier, Look> = {
  recruta: { a: '#5d6152', b: '#363a2f', edge: '#9a9f86', mark: '#d9dccb' },
  soldado: { a: '#4f6b3c', b: '#283a20', edge: '#8fb174', mark: '#e3f0d4' },
  cabo: { a: '#2f5f78', b: '#18303f', edge: '#6fb1d3', mark: '#e0f2fb' },
  sargento: { a: '#8a5a2a', b: '#45280f', edge: '#d49a5a', mark: '#ffe6c4' },
  subtenente: { a: '#6d757e', b: '#30353b', edge: '#c9d1da', mark: '#ffffff' },
  oficial: { a: '#a07e22', b: '#4a3507', edge: '#f2d277', mark: '#fff3c9' },
  general: { a: '#8f1f1f', b: '#3d0909', edge: '#f2c94c', mark: '#ffd968' },
  elite1: { a: '#1b5c8f', b: '#081d33', edge: '#58c6ff', mark: '#c9f0ff' },
  elite2: { a: '#2c2f35', b: '#0c0d10', edge: '#ff8a2a', mark: '#ffb36b' },
  elite3: { a: '#a3321a', b: '#3a0d05', edge: '#ffb347', mark: '#fff0b8' },
};

const chevron = (y: number) => `<path d="M18 ${y + 8} L32 ${y} L46 ${y + 8} L46 ${y + 13} L32 ${y + 5} L18 ${y + 13} Z"/>`;
const bar = (y: number) => `<rect x="20" y="${y}" width="24" height="6" rx="1"/>`;
const star = (cx: number, cy: number, r: number) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.42 : r;
    pts.push(`${(cx + Math.cos(ang) * rr).toFixed(2)},${(cy + Math.sin(ang) * rr).toFixed(2)}`);
  }
  return `<polygon points="${pts.join(' ')}"/>`;
};
const laurel = '<path d="M14 40 Q12 26 22 17 Q17 28 20 40 Z M50 40 Q52 26 42 17 Q47 28 44 40 Z" opacity=".85"/>';

function emblem(r: Rank): string {
  switch (r.tier) {
    case 'recruta': return chevron(22);
    case 'soldado': return chevron(17) + chevron(26);
    case 'cabo': return chevron(13) + chevron(22) + chevron(31);
    case 'sargento': return chevron(11) + chevron(19) + chevron(27) + '<path d="M18 37 Q32 45 46 37 L46 41 Q32 49 18 41 Z"/>';
    case 'subtenente': return bar(19) + star(32, 33, 6);
    case 'oficial': return bar(14) + bar(23) + star(32, 37, 6);
    case 'general': return laurel + star(32, 28, 11);
    case 'elite1': return '<path d="M35 10 L22 33 L31 33 L27 50 L43 25 L34 25 L39 10 Z"/>'; // raio
    case 'elite2': return '<path d="M32 11 L45 28 L32 45 L19 28 Z M32 19 L39 28 L32 37 L25 28 Z" fill-rule="evenodd"/>' + bar(46); // diamante de aço
    case 'elite3': return '<path d="M32 12 Q40 22 37 30 Q44 26 45 18 Q52 32 42 42 Q36 48 32 48 Q28 48 22 42 Q12 32 19 18 Q20 26 27 30 Q24 22 32 12 Z"/>'; // chama
  }
}

/** Pinos da posição dentro do grupo: até 6 por linha, centralizados. */
function pips(step: number): string {
  const out: string[] = [];
  const rows = Math.ceil(step / 6);
  for (let row = 0; row < rows; row++) {
    const n = Math.min(6, step - row * 6), y = (rows === 1 ? 48.5 : 46) + row * 5.5;
    for (let i = 0; i < n; i++) {
      const x = 32 + (i - (n - 1) / 2) * 5.6;
      out.push(`<rect x="${(x - 1.6).toFixed(1)}" y="${y}" width="3.2" height="3.2" transform="rotate(45 ${x.toFixed(1)} ${y + 1.6})"/>`);
    }
  }
  return out.join('');
}

let uid = 0;

/** SVG da insígnia da patente (1..90). `size` em pixels. */
export function rankBadge(level: number, size = 48): string {
  const r = RANKS[Math.min(RANKS.length, Math.max(1, Math.floor(level) || 1)) - 1];
  const L = LOOKS[r.tier], id = `sfbr-rk-${++uid}`;
  const s = Math.max(8, Math.round(size));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="Patente ${r.level}">`
    + `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.a}"/><stop offset="1" stop-color="${L.b}"/></linearGradient></defs>`
    + `<path d="M32 2 L58 12 L58 36 Q58 54 32 62 Q6 54 6 36 L6 12 Z" fill="url(#${id})" stroke="${L.edge}" stroke-width="2.5"/>`
    + `<path d="M32 6 L54 14.5 L54 20 L10 20 L10 14.5 Z" fill="#fff" opacity=".07"/>`
    + `<g fill="${L.mark}" transform="translate(32 25) scale(.8) translate(-32 -28)">${emblem(r)}</g>`
    + `<g fill="${L.edge}">${pips(r.step)}</g>`
    + '</svg>';
}
