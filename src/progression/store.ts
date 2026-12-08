// Progresso salvo no navegador. Por enquanto o jogo é local; quando houver servidor,
// o XP tem que ser calculado e guardado lá (o cliente não pode decidir o próprio XP).

import { matchXp, PERF_KEYS, XP_RULES, rankForXp, xpAfterLeave, type MatchReport, type MatchResult, type MatchXp, type Perf } from './xp';

export const PROGRESS_KEY = 'sfbr-progresso-v1';

/** Último acontecimento, para o lobby mostrar quando o jogador voltar. */
export type PendingEvent =
  | { kind: 'match'; xp: MatchXp; fromLevel: number; toLevel: number }
  | { kind: 'leave'; lost: number; fromLevel: number; toLevel: number };

/** Números da partida guardados no histórico (já limpos). */
export interface MatchStats {
  secondsPlayed: number;
  kills: number;
  assists: number;
  headshots: number;
  objectives: number;
  /** 0..100, ou null se atirou pouco para contar */
  accuracyPct: number | null;
  /** posição no placar, ou null se não informada */
  place: number | null;
  players: number | null;
}

/** Uma linha do histórico: resultado (ou abandono) e XP ganho/perdido. */
export interface HistoryEntry {
  /** quando terminou (ms desde 1970) */
  at: number;
  result: MatchResult | 'leave';
  /** positivo ganhou, negativo perdeu */
  xp: number;
  /** só em partidas terminadas: de onde veio o XP e os números da partida */
  detail?: { xp: MatchXp; stats: MatchStats };
}
export const HISTORY_MAX = 10;

export interface Progress {
  xp: number;
  /** dia (AAAA-MM-DD, hora local) da última "primeira vitória do dia" */
  firstWinDay: string;
  pending: PendingEvent | null;
  /** últimas partidas, a mais recente primeiro */
  history: HistoryEntry[];
}

/** Progresso de quem nunca jogou. */
export const newProgress = (): Progress => ({ xp: 0, firstWinDay: '', pending: null, history: [] });
const fresh = newProgress;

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

function parsePerf(v: unknown): Perf {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = {} as Perf;
  for (const k of PERF_KEYS) out[k] = isNum(o[k]) && o[k] >= 0 ? o[k] : 0; // dado antigo sem detalhe: zeros
  return out;
}

const RESULTS = ['win', 'draw', 'loss', 'leave'];
function parseHistory(v: unknown): HistoryEntry[] {
  if (!Array.isArray(v)) return [];
  const out: HistoryEntry[] = [];
  for (const e of v.slice(0, HISTORY_MAX)) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    if (!(isNum(o.at) && isNum(o.xp) && typeof o.result === 'string' && RESULTS.includes(o.result))) continue;
    const entry: HistoryEntry = { at: o.at, xp: Math.round(o.xp), result: o.result as HistoryEntry['result'] };
    const d = o.detail as Record<string, unknown> | undefined;
    if (o.result !== 'leave' && d && typeof d === 'object') {
      const xp = parseMatchXp(d.xp), stats = parseStats(d.stats);
      if (xp && stats) entry.detail = { xp, stats };
    }
    out.push(entry);
  }
  return out;
}

const intOrNull = (v: unknown) => (isNum(v) && v >= 0 ? Math.floor(v) : null);
function parseStats(v: unknown): MatchStats | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => intOrNull(o[k]) ?? 0;
  const acc = intOrNull(o.accuracyPct);
  return { secondsPlayed: n('secondsPlayed'), kills: n('kills'), assists: n('assists'), headshots: n('headshots'), objectives: n('objectives'),
    accuracyPct: acc === null ? null : Math.min(100, acc), place: intOrNull(o.place) || null, players: intOrNull(o.players) || null };
}

function parseMatchXp(v: unknown): MatchXp | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as Record<string, unknown>;
  if (!(isNum(x.base) && isNum(x.bonus) && isNum(x.total) && typeof x.firstWin === 'boolean')) return null;
  return { base: x.base, bonus: x.bonus, total: x.total, firstWin: x.firstWin, perf: parsePerf(x.perf) };
}

/** Limpa os números do relatório para guardar (mesmas regras do cálculo de XP). */
export function statsOf(r: MatchReport): MatchStats {
  const n = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
  const kills = n(r.kills, 1000), shots = n(r.shotsFired, 1e6), hits = Math.min(shots, n(r.shotsHit, 1e6));
  const players = n(r.players, 64), place = n(r.place, 64);
  return {
    secondsPlayed: n(r.secondsPlayed, 24 * 3600), kills, assists: n(r.assists, 1000), headshots: Math.min(kills, n(r.headshots, 1000)),
    objectives: n(r.objectives, 1000),
    accuracyPct: shots >= XP_RULES.minShotsForAccuracy ? Math.round((hits / shots) * 100) : null,
    place: players && place >= 1 && place <= players ? place : null, players: players || null,
  };
}

const addHistory = (h: HistoryEntry[], e: HistoryEntry) => [e, ...h].slice(0, HISTORY_MAX);

function parsePending(v: unknown): PendingEvent | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isLevel(o.fromLevel) || !isLevel(o.toLevel)) return null;
  if (o.kind === 'leave' && isNum(o.lost)) return { kind: 'leave', lost: o.lost, fromLevel: o.fromLevel, toLevel: o.toLevel };
  if (o.kind === 'match') {
    const xp = parseMatchXp(o.xp);
    if (xp) return { kind: 'match', xp, fromLevel: o.fromLevel, toLevel: o.toLevel };
  }
  return null;
}

/** Lê o progresso salvo. Dado estragado nunca quebra o jogo: volta para o padrão. */
export function parseProgress(raw: string | null): Progress {
  const out = fresh();
  if (!raw) return out;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return out; }
  if (!d || typeof d !== 'object') return out;
  const o = d as Record<string, unknown>;
  if (isNum(o.xp) && o.xp >= 0) out.xp = Math.floor(o.xp);
  if (typeof o.firstWinDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.firstWinDay)) out.firstWinDay = o.firstWinDay;
  out.pending = parsePending(o.pending);
  out.history = parseHistory(o.history);
  return out;
}

export function loadProgress(kv: KV | null = storage()): Progress {
  try { return parseProgress(kv?.getItem(PROGRESS_KEY) ?? null); } catch { return fresh(); }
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
    const perf = {} as Perf;
    for (const k of PERF_KEYS) perf[k] = a.perf[k] + b.perf[k];
    return { ...next, fromLevel, xp: { base: a.base + b.base, bonus: a.bonus + b.bonus, total: a.total + b.total, firstWin: a.firstWin || b.firstWin, perf } };
  }
  if (old.kind === 'leave' && next.kind === 'leave') return { ...next, fromLevel, lost: old.lost + next.lost };
  return { ...next, fromLevel };
}

/** Regra pura do fim de partida. */
export function applyMatch(p: Progress, input: MatchReport, now: Date): Progress {
  // resultado desconhecido (código sem tipo) conta como derrota, para o salvo e o lido baterem
  const report: MatchReport = (['win', 'draw', 'loss'] as string[]).includes(input.result) ? input : { ...input, result: 'loss' };
  const today = dayKey(now);
  const xp = matchXp(report, p.firstWinDay !== today);
  const next = p.xp + xp.total;
  return {
    xp: next,
    firstWinDay: xp.firstWin ? today : p.firstWinDay,
    history: addHistory(p.history, { at: now.getTime(), result: report.result, xp: xp.total, detail: { xp, stats: statsOf(report) } }),
    pending: mergePending(p.pending, { kind: 'match', xp, fromLevel: rankForXp(p.xp).level, toLevel: rankForXp(next).level }),
  };
}

/** Regra pura do abandono. */
export function applyLeave(p: Progress, now = new Date()): Progress {
  const next = xpAfterLeave(p.xp);
  const level = rankForXp(p.xp).level;
  return { ...p, xp: next, history: addHistory(p.history, { at: now.getTime(), result: 'leave', xp: next - p.xp }), pending: mergePending(p.pending, { kind: 'leave', lost: p.xp - next, fromLevel: level, toLevel: level }) };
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

/** Última partida (ou abandono), a mais recente primeiro no histórico. */
export function lastMatch(kv: KV | null = storage()): HistoryEntry | null {
  return loadProgress(kv).history[0] ?? null;
}

/** Últimas partidas, abandonos incluídos, a mais recente primeiro. */
export function matchHistory(limit = HISTORY_MAX, kv: KV | null = storage()): HistoryEntry[] {
  return loadProgress(kv).history.slice(0, Math.max(0, Math.floor(limit) || 0));
}
