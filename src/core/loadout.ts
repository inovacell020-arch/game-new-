import { catalogEntry, type Slot } from './catalog';

// Equipamento escolhido no Armazém do lobby (e lido pelo jogo ao começar a
// partida). Validado campo a campo: dado salvo nunca quebra o jogo.

export interface Loadout {
  primary: string;
  secondary: string;
  /** até 2 granadas (pode repetir) */
  grenades: string[];
}

export const LOADOUT_KEY = 'sfbr-equipamento-v1';
export const MAX_GRENADES = 2;
export const DEFAULT_LOADOUT: Loadout = { primary: 'rifle', secondary: 'pistol', grenades: ['gren-frag', 'gren-flash'] };

const isSlot = (id: unknown, slot: Slot): id is string => typeof id === 'string' && catalogEntry(id)?.slot === slot;

export function parseLoadout(raw: string | null): Loadout {
  const out: Loadout = { ...DEFAULT_LOADOUT, grenades: [...DEFAULT_LOADOUT.grenades] };
  if (!raw) return out;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return out; }
  if (!d || typeof d !== 'object') return out;
  const o = d as Record<string, unknown>;
  if (isSlot(o.primary, 'primary')) out.primary = o.primary;
  if (isSlot(o.secondary, 'secondary')) out.secondary = o.secondary;
  if (Array.isArray(o.grenades) && o.grenades.length <= MAX_GRENADES && o.grenades.every((g) => isSlot(g, 'grenade'))) out.grenades = [...o.grenades];
  return out;
}

export function loadLoadout(): Loadout {
  try { return parseLoadout(localStorage.getItem(LOADOUT_KEY)); } catch { return parseLoadout(null); }
}

export function saveLoadout(l: Loadout) {
  const valid = parseLoadout(JSON.stringify(l));
  try { localStorage.setItem(LOADOUT_KEY, JSON.stringify(valid)); } catch { /* opcional */ }
  return valid;
}
