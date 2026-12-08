// Regras do Armazém (sem DOM): categorias, equipar e barras de atributos.
// Os dados das armas vêm do catálogo do jogo (src/core/catalog.ts).

import { CATALOG, catalogEntry, type CatalogEntry, type WeaponClass } from '../core/catalog';
import { MAX_GRENADES, type Loadout } from '../core/loadout';

export interface Category { cls: WeaponClass; name: string }

export const CATEGORIES: readonly Category[] = [
  { cls: 'rifle', name: 'Fuzis' },
  { cls: 'smg', name: 'Submetralhadoras' },
  { cls: 'shotgun', name: 'Escopetas' },
  { cls: 'sniper', name: 'Precisão' },
  { cls: 'mg', name: 'Metralhadoras' },
  { cls: 'pistol', name: 'Pistolas' },
  { cls: 'grenade', name: 'Granadas' },
];

export const SLOT_NAMES = { primary: 'Principal', secondary: 'Secundária', grenade: 'Granada' } as const;

export const weaponsOf = (cls: WeaponClass): CatalogEntry[] => CATALOG.filter((e) => e.cls === cls);

/**
 * Equipa a arma no espaço certo. Granadas: `grenadeIndex` diz qual dos 2 espaços
 * (sem ele, ocupa o primeiro vazio ou troca a última). Id desconhecido não muda nada.
 */
export function equip(l: Loadout, id: string, grenadeIndex?: number): Loadout {
  const e = catalogEntry(id);
  if (!e) return l;
  if (e.slot === 'primary') return { ...l, primary: id };
  if (e.slot === 'secondary') return { ...l, secondary: id };
  const g = [...l.grenades];
  const i = grenadeIndex ?? (g.length < MAX_GRENADES ? g.length : MAX_GRENADES - 1);
  if (i < 0 || i >= MAX_GRENADES) return l;
  if (i >= g.length) g.push(id); else g[i] = id;
  return { ...l, grenades: g };
}

/** Tira a granada do espaço (principal e secundária não podem ficar vazias). */
export function unequipGrenade(l: Loadout, index: number): Loadout {
  return { ...l, grenades: l.grenades.filter((_, i) => i !== index) };
}

export const isEquipped = (l: Loadout, id: string): boolean =>
  l.primary === id || l.secondary === id || l.grenades.includes(id);

export interface StatBar { label: string; value: number; text: string }

const maxOf = (k: keyof CatalogEntry['stats'], list: readonly CatalogEntry[]) => Math.max(1, ...list.map((e) => e.stats[k]));

/**
 * Barras de 0 a 1 para comparar armas, relativas às armas do mesmo tipo de espaço
 * (pistola compara com pistola e fuzil, não com granada). Recarga menor = barra maior.
 */
export function statBars(e: CatalogEntry): StatBar[] {
  const s = e.stats;
  if (e.slot === 'grenade') {
    const maxG = maxOf('damage', CATALOG.filter((x) => x.slot === 'grenade'));
    return [{ label: 'Dano', value: s.damage / maxG, text: s.damage ? String(s.damage) : '—' }];
  }
  const pool = CATALOG.filter((x) => x.slot !== 'grenade');
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const maxReload = maxOf('reload', pool);
  return [
    { label: 'Dano', value: clamp(s.damage / maxOf('damage', pool)), text: String(s.damage) },
    { label: 'Cadência', value: clamp(s.fireRate / maxOf('fireRate', pool)), text: `${s.fireRate} tiros/min` },
    { label: 'Pente', value: clamp(s.mag / maxOf('mag', pool)), text: String(s.mag) },
    { label: 'Recarga', value: clamp(1 - s.reload / (maxReload * 1.15)), text: `${s.reload.toFixed(1)} s` },
    { label: 'Controle', value: clamp(1 - s.recoil), text: `${Math.round((1 - s.recoil) * 100)}` },
    { label: 'Mobilidade', value: clamp(s.mobility), text: `${Math.round(s.mobility * 100)}` },
  ];
}
