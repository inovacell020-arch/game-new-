// Loja (ainda "em breve"): moeda ganha jogando, preços das armas (aluguel ou
// para sempre, com venda) e skins. Só dados e contas: nada é comprado ainda.
// Valores provisórios, para conversar; quando houver servidor, o saldo e as
// compras passam a ser guardados lá (no navegador dá para trapacear).

import { CATALOG, type CatalogEntry, type WeaponClass } from '../core/catalog';
import { DEFAULT_LOADOUT } from '../core/loadout';

/** Nome da moeda ganha jogando (parecida com a moeda de jogo de shooters online, nome próprio). */
export const CURRENCY = { name: 'Créditos', short: 'CR' } as const;

/** Como se ganha CR numa partida (provisório; mesmo formato das regras de XP). */
export const CR_RULES = {
  perMinute: 25,
  maxMinutes: 20,
  factor: { win: 1, draw: 0.75, loss: 0.5 },
  perKill: 3,
  perObjective: 15,
  maxBonus: 150,
  firstWinOfDay: 300,
  leave: 0,
} as const;

/** CR de uma partida pelas regras acima (para mostrar exemplos na aba). */
export function crForMatch(m: { result: 'win' | 'draw' | 'loss' | 'leave'; minutes: number; kills?: number; objectives?: number; firstWin?: boolean }): number {
  if (m.result === 'leave') return CR_RULES.leave;
  const R = CR_RULES;
  const time = Math.min(Math.max(m.minutes, 0), R.maxMinutes) * R.perMinute * R.factor[m.result];
  const bonus = Math.min((m.kills ?? 0) * R.perKill + (m.objectives ?? 0) * R.perObjective, R.maxBonus);
  return Math.round(time + bonus + (m.firstWin && m.result === 'win' ? R.firstWinOfDay : 0));
}

export type RentDays = 1 | 7 | 30;
export const RENT_DAYS: readonly RentDays[] = [1, 7, 30];

export interface WeaponPrice {
  id: string;
  /** já vem com a conta (arma padrão): de graça, não vende */
  starter: boolean;
  /** patente mínima para comprar */
  minLevel: number;
  /** comprar para sempre */
  permanent: number;
  rent: Record<RentDays, number>;
  /** quanto volta ao vender uma arma comprada para sempre */
  sell: number;
}

/** preço base (para sempre) por tipo de arma; ajustado pela "força" da arma dentro do tipo */
const CLASS_BASE: Record<WeaponClass, number> = { rifle: 24000, smg: 18000, shotgun: 16000, sniper: 30000, mg: 34000, pistol: 7000, grenade: 2500 };
const CLASS_LEVEL: Record<WeaponClass, number> = { rifle: 5, smg: 3, shotgun: 4, sniper: 8, mg: 12, pistol: 2, grenade: 1 };
export const SELL_RATE = 0.4;
const STARTERS = new Set<string>([DEFAULT_LOADOUT.primary, DEFAULT_LOADOUT.secondary, ...DEFAULT_LOADOUT.grenades, 'gren-smoke']);

const round = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

/** dano por segundo aproximado: só para ordenar armas do mesmo tipo */
function power(e: CatalogEntry): number {
  return e.cls === 'grenade' ? e.stats.damage + 60 : e.stats.damage * Math.max(e.stats.fireRate, 60) * (1.3 - e.stats.recoil * 0.3);
}

export function weaponPrice(e: CatalogEntry): WeaponPrice {
  const starter = STARTERS.has(e.id);
  const same = CATALOG.filter((o) => o.cls === e.cls);
  const powers = same.map(power), lo = Math.min(...powers), hi = Math.max(...powers);
  const t = hi > lo ? (power(e) - lo) / (hi - lo) : 0.5; // 0 = mais fraca do tipo, 1 = mais forte
  const permanent = starter ? 0 : round(CLASS_BASE[e.cls] * (0.8 + 0.4 * t), 500);
  const rent = (frac: number) => (starter ? 0 : round(permanent * frac, 50));
  return {
    id: e.id, starter,
    minLevel: starter ? 1 : CLASS_LEVEL[e.cls] + Math.round(t * 6),
    permanent,
    // alugar compensa para testar; comprar compensa a partir de ~2 meses
    rent: { 1: rent(0.04), 7: rent(0.2), 30: rent(0.55) },
    sell: starter ? 0 : round(permanent * SELL_RATE, 50),
  };
}

export type Rarity = 'comum' | 'rara' | 'epica' | 'lendaria';
export const RARITY: Record<Rarity, { name: string; color: string; price: number }> = {
  comum: { name: 'Comum', color: '#a9b4bd', price: 1500 },
  rara: { name: 'Rara', color: '#4aa3ff', price: 4000 },
  epica: { name: 'Épica', color: '#b46cff', price: 9000 },
  lendaria: { name: 'Lendária', color: '#f2b233', price: 20000 },
};

export interface Skin {
  id: string;
  name: string;
  rarity: Rarity;
  /** cor da arma e padrão desenhado por cima (prévia em SVG/CSS) */
  color: string;
  pattern: 'liso' | 'camuflado' | 'listras' | 'digital' | 'brasa';
  /** em que arma (id do catálogo) ou "todas" do tipo */
  weapon: string;
  price: number;
}

const S = (id: string, name: string, rarity: Rarity, color: string, pattern: Skin['pattern'], weapon: string, price?: number): Skin =>
  ({ id, name, rarity, color, pattern, weapon, price: price ?? RARITY[rarity].price });

/** primeiras skins planejadas (nomes e cores próprios) */
export const SKINS: readonly Skin[] = [
  S('cais-cinza', 'Cais Cinza', 'comum', '#7d8790', 'liso', 'rifle'),
  S('mato-seco', 'Mato Seco', 'comum', '#8a7a52', 'camuflado', 'smg-k5'),
  S('areia-porto', 'Areia do Porto', 'comum', '#b8a27a', 'camuflado', 'shotgun'),
  S('noite-fria', 'Noite Fria', 'rara', '#2f4a66', 'digital', 'rifle-c4'),
  S('ferrugem', 'Ferrugem', 'rara', '#9c4f2e', 'listras', 'pistol'),
  S('verde-mata', 'Verde Mata', 'rara', '#3e6b3a', 'camuflado', 'sniper-s08'),
  S('tempestade', 'Tempestade', 'epica', '#5b4a8c', 'digital', 'smg-p50'),
  S('carbono', 'Carbono', 'epica', '#2a2d31', 'listras', 'sniper-p338'),
  S('ipe-amarelo', 'Ipê Amarelo', 'epica', '#d8b23a', 'listras', 'rifle-a7'),
  S('lava', 'Lava', 'lendaria', '#c0441f', 'brasa', 'rifle'),
  S('ouro-velho', 'Ouro Velho', 'lendaria', '#c9a043', 'liso', 'pistol-d50'),
  S('aurora', 'Aurora', 'lendaria', '#3fb59a', 'brasa', 'mg-l200'),
];
