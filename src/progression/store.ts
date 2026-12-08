// Progresso salvo no navegador. Por enquanto o jogo é local; quando houver servidor,
// o XP tem que ser calculado e guardado lá (o cliente não pode decidir o próprio XP).

import { matchXp, rankForXp, xpAfterLeave, type MatchReport, type MatchXp } from './xp';

export const PROGRESS_KEY = 'sfbr-progresso-v1';

/** Último acontecimento, para o lobby mostrar quando o jogador voltar. */
export type PendingEvent =
  | { kind: 'match'; xp: MatchXp; fromLevel: number; toLevel: number }
  | { kind: 'leave'; lost: number; fromLevel: number; toLevel: number };

export interface Progress {
  xp: number;
  /** dia (AAAA-MM-DD, hora local) da última "primeira vitória do dia" */
  firstWinDay: string;
  pending: PendingEvent | null;
}

export const NEW_PROGRESS: Readonly<Progress> = Object.freeze({ xp: 0, firstWinDay: '', pending: null });

type KV = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): KV | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const isLevel = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 90;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parsePending(v: unknown): PendingEvent | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isLevel(o.fromLevel) || !isLevel(o.toLevel)) return null;
  if (o.kind === 'leave' && isNum(o.lost)) return { kind: 'leave', lost: o.lost, fromLevel: o.fromLevel, toLevel: o.toLevel };
  if (o.kind === 'match' && o.xp && typeof o.xp === 'object') {
    const x = o.xp as Record<string, unknown>;
    if (isNum(x.base) && isNum(x.bonus) && isNum(x.total) && typeof x.firstWin === 'boolean')
      return { kind: 'match', xp: { base: x.base, bonus: x.bonus, total: x.total, firstWin: x.firstWin }, fromLevel: o.fromLevel, toLevel: o.toLevel };
  }
  return null;
}

/** Lê o progresso salvo. Dado estragado nunca quebra o jogo: volta para o padrão. */
export function parseProgress(raw: string | null): Progress {
  const out: Progress = { ...NEW_PROGRESS };
  if (!raw) return out;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return out; }
  if (!d || typeof d !== 'object') return out;
  const o = d as Record<string, unknown>;
  if (isNum(o.xp) && o.xp >= 0) out.xp = Math.floor(o.xp);
  if (typeof o.firstWinDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.firstWinDay)) out.firstWinDay = o.firstWinDay;
  out.pending = parsePending(o.pending);
  return out;
}

export function loadProgress(kv: KV | null = storage()): Progress {
  try { return parseProgress(kv?.getItem(PROGRESS_KEY) ?? null); } catch { return { ...NEW_PROGRESS }; }
}

export function saveProgress(p: Progress, kv: KV | null = storage()): void {
  try { kv?.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* sem espaço ou bloqueado: segue sem salvar */ }
}

/**
 * Junta um acontecimento novo com um que o jogador ainda não viu (ex.: duas partidas sem passar pelo lobby),
 * para não perder a tela de subida de patente nem o XP somado.
 */
export function mergePending(old: PendingEvent | null, next: PendingEvent): PendingEvent {
  if (!old) return next;
  const fromLevel = Math.min(old.fromLevel, next.fromLevel);
  if (old.kind === 'match' && next.kind === 'match') {
    const a = old.xp, b = next.xp;
    return { ...next, fromLevel, xp: { base: a.base + b.base, bonus: a.bonus + b.bonus, total: a.total + b.total, firstWin: a.firstWin || b.firstWin } };
  }
  if (old.kind === 'leave' && next.kind === 'leave') return { ...next, fromLevel, lost: old.lost + next.lost };
  return { ...next, fromLevel };
}

/** Regra pura do fim de partida. */
export function applyMatch(p: Progress, report: MatchReport, now: Date): Progress {
  const today = dayKey(now);
  const xp = matchXp(report, p.firstWinDay !== today);
  const next = p.xp + xp.total;
  return {
    xp: next,
    firstWinDay: xp.firstWin ? today : p.firstWinDay,
    pending: mergePending(p.pending, { kind: 'match', xp, fromLevel: rankForXp(p.xp).level, toLevel: rankForXp(next).level }),
  };
}

/** Regra pura do abandono. */
export function applyLeave(p: Progress): Progress {
  const next = xpAfterLeave(p.xp);
  const level = rankForXp(p.xp).level;
  return { ...p, xp: next, pending: mergePending(p.pending, { kind: 'leave', lost: p.xp - next, fromLevel: level, toLevel: level }) };
}

/** Chamar quando a partida termina normalmente. */
export function reportMatchEnd(report: MatchReport, kv: KV | null = storage(), now = new Date()): Progress {
  const p = applyMatch(loadProgress(kv), report, now);
  saveProgress(p, kv);
  return p;
}

/** Chamar quando o jogador sai de uma partida em andamento (menu, fechar aba). */
export function reportLeave(kv: KV | null = storage()): Progress {
  const p = applyLeave(loadProgress(kv));
  saveProgress(p, kv);
  return p;
}

/** Pega o acontecimento pendente e limpa, para não mostrar duas vezes. */
export function takePending(kv: KV | null = storage()): PendingEvent | null {
  const p = loadProgress(kv);
  if (!p.pending) return null;
  saveProgress({ ...p, pending: null }, kv);
  return p.pending;
}
