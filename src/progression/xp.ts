// Regras de XP: quanto cada partida dá, quanto se perde ao abandonar e em que patente o XP cai.
// Funções puras: nada de DOM nem localStorage aqui.

import { MAX_LEVEL, RANKS, type Rank } from './ranks';

export type MatchResult = 'win' | 'draw' | 'loss';

export interface MatchReport {
  result: MatchResult;
  /** segundos que o jogador ficou na partida */
  secondsPlayed: number;
  kills?: number;
  assists?: number;
  /** abates com tiro na cabeça (contam também em kills) */
  headshots?: number;
  /** bomba plantada/desarmada, refém resgatado etc. */
  objectives?: number;
  shotsFired?: number;
  shotsHit?: number;
  /** posição no placar (1 = melhor) e total de jogadores na partida */
  place?: number;
  players?: number;
}

/** XP de cada parte do desempenho. */
export interface Perf {
  kills: number;
  assists: number;
  headshots: number;
  objectives: number;
  accuracy: number;
  place: number;
}

export const PERF_KEYS = ['kills', 'assists', 'headshots', 'objectives', 'accuracy', 'place'] as const;
export const PERF_LABELS: Record<keyof Perf, string> = {
  kills: 'Abates', assists: 'Assistências', headshots: 'Tiros na cabeça', objectives: 'Objetivos', accuracy: 'Precisão', place: 'Posição no placar',
};

export const XP_RULES = Object.freeze({
  perMinute: 60,
  /** depois disso o tempo não conta mais (evita partida "eterna" para farmar) */
  maxMinutes: 20,
  factor: { win: 1, draw: 0.75, loss: 0.5 } as Record<MatchResult, number>,
  perKill: 10,
  perAssist: 5,
  perHeadshot: 5,
  perObjective: 50,
  /** precisão só conta com pelo menos esse número de tiros; vale até 100 XP (100% de acerto) */
  minShotsForAccuracy: 20,
  maxAccuracy: 100,
  /** 1º do placar (MVP) e 2º/3º, só com 4+ jogadores */
  mvp: 100,
  top3: 50,
  maxBonus: 600,
  /** primeira vitória do dia multiplica a parte do tempo */
  firstWinMultiplier: 2,
  /** XP perdido ao abandonar uma partida em andamento */
  leavePenalty: 450,
  /** abandonos perdoados (só aviso) dentro da janela; do seguinte em diante vem o castigo */
  leavesForgiven: 1,
  /** janela em que os abandonos são contados */
  leaveWindowHours: 24,
  /** castigo: minutos sem poder iniciar partida */
  leaveTimeoutMinutes: 5,
});

export interface MatchXp {
  base: number;
  bonus: number;
  firstWin: boolean;
  total: number;
  /** de onde veio o bônus (antes do teto) */
  perf: Perf;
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
  const kills = clampInt(r.kills, 0, 1000);
  const shots = clampInt(r.shotsFired, 0, 1e6), hits = Math.min(shots, clampInt(r.shotsHit, 0, 1e6));
  const players = clampInt(r.players, 0, 64), place = clampInt(r.place, 0, 64);
  const perf: Perf = {
    kills: kills * XP_RULES.perKill,
    assists: clampInt(r.assists, 0, 1000) * XP_RULES.perAssist,
    headshots: Math.min(kills, clampInt(r.headshots, 0, 1000)) * XP_RULES.perHeadshot,
    objectives: clampInt(r.objectives, 0, 1000) * XP_RULES.perObjective,
    accuracy: shots >= XP_RULES.minShotsForAccuracy ? Math.round((hits / shots) * XP_RULES.maxAccuracy) : 0,
    place: players >= 4 && place >= 1 && place <= players ? (place === 1 ? XP_RULES.mvp : place <= 3 ? XP_RULES.top3 : 0) : 0,
  };
  const raw = PERF_KEYS.reduce((sum, k) => sum + perf[k], 0);
  const bonus = Math.min(XP_RULES.maxBonus, raw);
  return { base, bonus, firstWin, total: base + bonus, perf };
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
