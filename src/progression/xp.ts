// Regras de XP: quanto cada partida dá, quanto se perde ao abandonar e em que patente o XP cai.
// Funções puras: nada de DOM nem localStorage aqui.

import { MAX_LEVEL, RANKS, type Rank } from './ranks';

export type MatchResult = 'win' | 'draw' | 'loss';

export interface MatchReport {
  result: MatchResult;
  /** segundos que o jogador ficou na partida */
  secondsPlayed: number;
  kills?: number;
  /** bomba plantada/desarmada, refém resgatado etc. */
  objectives?: number;
}

export const XP_RULES = Object.freeze({
  perMinute: 60,
  /** depois disso o tempo não conta mais (evita partida "eterna" para farmar) */
  maxMinutes: 20,
  factor: { win: 1, draw: 0.75, loss: 0.5 } as Record<MatchResult, number>,
  perKill: 10,
  perObjective: 50,
  maxBonus: 400,
  /** primeira vitória do dia multiplica a parte do tempo */
  firstWinMultiplier: 2,
  /** XP perdido ao abandonar uma partida em andamento */
  leavePenalty: 450,
});

export interface MatchXp {
  base: number;
  bonus: number;
  firstWin: boolean;
  total: number;
}

/** Número inteiro e finito, preso entre min e max (entrada ruim vira min). */
function clampInt(v: unknown, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : min;
  return Math.min(max, Math.max(min, n));
}

export function matchXp(r: MatchReport, firstWinToday: boolean): MatchXp {
  const factor = XP_RULES.factor[r.result] ?? 0;
  const minutes = Math.min(XP_RULES.maxMinutes, Math.max(0, Number.isFinite(r.secondsPlayed) ? r.secondsPlayed : 0) / 60);
  const firstWin = r.result === 'win' && firstWinToday;
  const base = Math.round(minutes * XP_RULES.perMinute * factor * (firstWin ? XP_RULES.firstWinMultiplier : 1));
  const raw = clampInt(r.kills, 0, 1000) * XP_RULES.perKill + clampInt(r.objectives, 0, 1000) * XP_RULES.perObjective;
  const bonus = Math.min(XP_RULES.maxBonus, raw);
  return { base, bonus, firstWin, total: base + bonus };
}

/** Patente de quem tem esse XP total. */
export function rankForXp(xp: number): Rank {
  let lo = 0, hi = RANKS.length - 1;
  while (lo < hi) { // maior patente com rank.xp <= xp
    const mid = (lo + hi + 1) >> 1;
    if (RANKS[mid].xp <= xp) lo = mid; else hi = mid - 1;
  }
  return RANKS[lo];
}

export interface RankInfo {
  rank: Rank;
  name: string;
  level: number;
  /** 0..1 até a próxima patente (1 na última) */
  progress: number;
  /** XP que falta para a próxima (0 na última) */
  xpToNext: number;
  next: Rank | null;
}

export function rankInfo(xp: number): RankInfo {
  const total = Number.isFinite(xp) ? Math.max(0, xp) : 0;
  const rank = rankForXp(total);
  const next = rank.level < MAX_LEVEL ? RANKS[rank.level] : null;
  const progress = next ? (total - rank.xp) / (next.xp - rank.xp) : 1;
  return { rank, name: rank.name, level: rank.level, progress, xpToNext: next ? next.xp - total : 0, next };
}

/** XP depois de abandonar: perde a multa, mas nunca cai abaixo do piso da patente atual. */
export function xpAfterLeave(xp: number): number {
  return Math.max(rankForXp(xp).xp, xp - XP_RULES.leavePenalty);
}
