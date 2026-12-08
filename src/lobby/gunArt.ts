// Silhueta das armas, gerada por código a partir do tipo (sem imagens, 100% original).
// A mesma forma serve para o desenho 2D do Armazém (SVG) e para o modelo 3D do lobby.

import type { CatalogEntry, WeaponClass } from '../core/catalog';

export interface GunShape {
  /** comprimento do corpo (unidades ~ metros) */
  body: number;
  height: number;
  barrel: number;
  stock: 'none' | 'short' | 'full';
  mag: 'none' | 'straight' | 'curved' | 'box' | 'tube';
  scope: boolean;
  /** cano grosso no fim (supressor) */
  suppressor: boolean;
  /** carregador atrás do gatilho */
  bullpup: boolean;
}

const BASE: Record<WeaponClass, GunShape> = {
  rifle: { body: 0.46, height: 0.09, barrel: 0.26, stock: 'full', mag: 'curved', scope: false, suppressor: false, bullpup: false },
  smg: { body: 0.32, height: 0.085, barrel: 0.12, stock: 'short', mag: 'straight', scope: false, suppressor: false, bullpup: false },
  shotgun: { body: 0.42, height: 0.08, barrel: 0.36, stock: 'full', mag: 'tube', scope: false, suppressor: false, bullpup: false },
  sniper: { body: 0.5, height: 0.08, barrel: 0.46, stock: 'full', mag: 'box', scope: true, suppressor: false, bullpup: false },
  mg: { body: 0.56, height: 0.12, barrel: 0.34, stock: 'full', mag: 'box', scope: false, suppressor: false, bullpup: false },
  pistol: { body: 0.18, height: 0.06, barrel: 0, stock: 'none', mag: 'none', scope: false, suppressor: false, bullpup: false },
  grenade: { body: 0, height: 0, barrel: 0, stock: 'none', mag: 'none', scope: false, suppressor: false, bullpup: false },
};

/** Ajustes por arma para que armas do mesmo tipo não fiquem iguais. */
const TWEAKS: Record<string, Partial<GunShape>> = {
  'rifle-c4': { mag: 'straight', stock: 'short', barrel: 0.22 },
  'rifle-g5': { body: 0.5, mag: 'straight' },
  'rifle-f3': { bullpup: true, body: 0.42, barrel: 0.18 },
  'rifle-a7': { bullpup: true, scope: true, body: 0.44, barrel: 0.2 },
  'sniper-s08': { body: 0.44, barrel: 0.38 },
  'sniper-g3a': { height: 0.1, mag: 'box', barrel: 0.4 },
  'smg-u45': { body: 0.36, mag: 'straight' },
  'smg-p50': { bullpup: true, body: 0.4, height: 0.1, mag: 'none' },
  'smg-m10': { body: 0.22, stock: 'none', barrel: 0.05 },
  'smg-t9': { body: 0.24, stock: 'short', suppressor: true, barrel: 0.16 },
  'shotgun-x12': { mag: 'box', stock: 'full', barrel: 0.3 },
  'pistol-u45': { suppressor: true, barrel: 0.1 },
  'pistol-d50': { body: 0.22, height: 0.07 },
};

export function gunShape(e: CatalogEntry): GunShape {
  return { ...BASE[e.cls], ...TWEAKS[e.id] };
}

/** Desenho de perfil (cano para a direita). Só números internos entram no SVG. */
export function gunSvg(e: CatalogEntry, color = 'currentColor'): string {
  if (e.cls === 'grenade') {
    const band = e.id === 'gren-flash' ? '#d9d9d9' : e.id === 'gren-smoke' ? '#8c9aa3' : '#f2b233';
    return `<svg viewBox="0 0 200 80" aria-hidden="true"><g fill="${color}"><ellipse cx="100" cy="48" rx="${e.id === 'gren-frag' ? 20 : 15}" ry="22"/><rect x="92" y="18" width="16" height="10" rx="2"/><path d="M108 20 q22 2 20 30 l-5 0 q1-22-15-24z"/><circle cx="86" cy="20" r="6" fill="none" stroke="${color}" stroke-width="3"/></g><rect x="${e.id === 'gren-frag' ? 80 : 85}" y="44" width="${e.id === 'gren-frag' ? 40 : 30}" height="6" fill="${band}"/></svg>`;
  }
  const g = gunShape(e);
  const k = 260; // metros -> unidades do desenho
  const total = g.body + g.barrel + (g.stock === 'full' ? 0.22 : g.stock === 'short' ? 0.12 : 0) + (g.suppressor ? 0.08 : 0);
  const scale = Math.min(1, 180 / (total * k));
  const S = (m: number) => m * k * scale;
  const top = 30, h = S(g.height) + 6;
  let x = 100 - S(total) / 2;
  const parts: string[] = [];
  if (g.stock !== 'none') {
    const w = S(g.stock === 'full' ? 0.22 : 0.12);
    parts.push(g.stock === 'full'
      ? `<path d="M${x} ${top + 2} L${x + w} ${top} L${x + w} ${top + h} L${x} ${top + h + 10}z"/>`
      : `<path d="M${x} ${top + 2} h${w} v4 h-${w - 4} v${h + 2} h-4z"/>`);
    x += w;
  }
  const bx = x, bw = S(g.body);
  parts.push(`<rect x="${bx}" y="${top}" width="${bw}" height="${h}" rx="2"/>`);
  // empunhadura e gatilho
  const gripX = g.bullpup ? bx + bw * 0.55 : bx + bw * (e.cls === 'pistol' ? 0.15 : 0.3);
  parts.push(`<path d="M${gripX} ${top + h} l6 0 l${e.cls === 'pistol' ? -4 : 4} ${e.cls === 'pistol' ? 26 : 20} l-9 0z"/>`);
  // carregador
  const magX = g.bullpup ? bx + bw * 0.18 : bx + bw * 0.55;
  if (g.mag === 'straight') parts.push(`<rect x="${magX}" y="${top + h}" width="8" height="${18 + h * 0.3}"/>`);
  if (g.mag === 'curved') parts.push(`<path d="M${magX} ${top + h} h9 q2 14 9 22 l-9 4 q-8-10-9-26z"/>`);
  if (g.mag === 'box') parts.push(`<rect x="${magX - 4}" y="${top + h}" width="${e.cls === 'mg' ? 22 : 12}" height="${e.cls === 'mg' ? 16 : 10}" rx="2"/>`);
  if (g.mag === 'tube') parts.push(`<rect x="${bx + bw}" y="${top + h - 4}" width="${S(g.barrel) * 0.8}" height="5" rx="2"/>`);
  if (g.scope) parts.push(`<rect x="${bx + bw * 0.25}" y="${top - 11}" width="${Math.max(30, bw * 0.45)}" height="8" rx="3"/><rect x="${bx + bw * 0.38}" y="${top - 4}" width="6" height="4"/>`);
  else if (e.cls !== 'pistol') parts.push(`<rect x="${bx + bw * 0.7}" y="${top - 4}" width="4" height="4"/>`);
  let ex = bx + bw;
  if (g.barrel > 0) { parts.push(`<rect x="${ex}" y="${top + 3}" width="${S(g.barrel)}" height="4"/>`); ex += S(g.barrel); }
  if (g.suppressor) parts.push(`<rect x="${ex}" y="${top + 1}" width="${S(0.08)}" height="8" rx="2"/>`);
  return `<svg viewBox="0 0 200 80" aria-hidden="true"><g fill="${color}">${parts.join('')}</g></svg>`;
}

/**
 * Foto da arma texturizada (os mesmos modelos 3D do jogo, fotografados em
 * public/armas/<id>.webp). Se a foto não carregar, volta para a silhueta.
 */
export function gunPic(e: CatalogEntry, cls = 'gun'): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `${cls} pic`;
  const img = document.createElement('img');
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  img.src = `./armas/${encodeURIComponent(e.id)}.webp`;
  img.addEventListener('error', () => { wrap.classList.remove('pic'); wrap.innerHTML = gunSvg(e); }, { once: true });
  wrap.append(img);
  return wrap;
}
