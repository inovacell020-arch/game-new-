// Progresso salvo no navegador. Por enquanto o jogo é local; quando houver servidor,
// o XP tem que ser calculado e guardado lá (o cliente não pode decidir o próprio XP).

import { matchXp, PERF_KEYS, XP_RULES, rankForXp, xpAfterLeave, type MatchReport, type MatchResult, type MatchXp, type Perf } from './xp';

export const PROGRESS_KEY = 'sfbr-progresso-v1';

/** Último acontecimento, para o lobby mostrar quando o jogador voltar. */
export type PendingEvent =
  | { kind: 'match'; xp: MatchXp; fromLevel: number; toLevel: number;
      /** abandono que aconteceu antes desta partida e o jogador ainda não viu */
      leave?: LeaveNotice }
  | { kind: 'leave'; lost: number; fromLevel: number; toLevel: number;
      /** abandono perdoado: só aviso de que o próximo dá castigo */
      warning: boolean;
      /** fim do castigo (ms desde 1970), 0 se não houve */
      blockedUntil: number };

/** O que avisar sobre um abandono. */
export interface LeaveNotice { lost: number; warning: boolean; blockedUntil: number }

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
  /** quando foram os abandonos recentes (ms), para o castigo */
  leaves: number[];
  /** até quando não pode iniciar partida (ms), 0 = livre */
  blockedUntil: number;
}

/** Progresso de quem nunca jogou. */
export const newProgress = (): Progress => ({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 });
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

function parseLeaveNotice(v: unknown): LeaveNotice | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isNum(o.lost)) return null;
  const blockedUntil = isNum(o.blockedUntil) && o.blockedUntil > 0 ? o.blockedUntil : 0;
  // salvo antigo, sem o campo: aviso se não houve castigo
  return { lost: o.lost, blockedUntil, warning: typeof o.warning === 'boolean' ? o.warning : blockedUntil === 0 };
}

function parsePending(v: unknown): PendingEvent | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isLevel(o.fromLevel) || !isLevel(o.toLevel)) return null;
  if (o.kind === 'leave') {
    const n = parseLeaveNotice(o);
    if (n) return { kind: 'leave', fromLevel: o.fromLevel, toLevel: o.toLevel, ...n };
  }
  if (o.kind === 'match') {
    const xp = parseMatchXp(o.xp);
    const leave = parseLeaveNotice(o.leave);
    if (xp) return { kind: 'match', xp, fromLevel: o.fromLevel, toLevel: o.toLevel, ...(leave ? { leave } : {}) };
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
  if (Array.isArray(o.leaves)) out.leaves = o.leaves.filter((t): t is number => isNum(t) && t > 0).slice(-20);
  if (isNum(o.blockedUntil) && o.blockedUntil > 0) out.blockedUntil = o.blockedUntil;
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
    const leave = next.leave ?? old.leave;
    return { ...next, fromLevel, ...(leave ? { leave } : {}), xp: { base: a.base + b.base, bonus: a.bonus + b.bonus, total: a.total + b.total, firstWin: a.firstWin || b.firstWin, perf } };
  }
  if (old.kind === 'leave' && next.kind === 'leave') return { ...next, fromLevel, lost: old.lost + next.lost }; // aviso/castigo: vale o mais novo
  if (old.kind === 'leave' && next.kind === 'match') // partida depois de um abandono não visto: guarda o aviso
    return { ...next, fromLevel, leave: { lost: old.lost, warning: old.warning, blockedUntil: old.blockedUntil } };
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
    ...p,
    xp: next,
    firstWinDay: xp.firstWin ? today : p.firstWinDay,
    history: addHistory(p.history, { at: now.getTime(), result: report.result, xp: xp.total, detail: { xp, stats: statsOf(report) } }),
    pending: mergePending(p.pending, { kind: 'match', xp, fromLevel: rankForXp(p.xp).level, toLevel: rankForXp(next).level }),
  };
}

const TIMEOUT_MS = XP_RULES.leaveTimeoutMinutes * 60_000;
const WINDOW_MS = XP_RULES.leaveWindowHours * 3_600_000;

/**
 * Regra pura do abandono: perde XP e conta o abandono. O 1º dentro da janela só gera aviso;
 * do 2º em diante o jogador fica alguns minutos sem poder iniciar partida.
 */
export function applyLeave(p: Progress, now = new Date()): Progress {
  const t = now.getTime();
  const next = xpAfterLeave(p.xp);
  const level = rankForXp(p.xp).level;
  // relógio voltou para trás: abandono "do futuro" conta como agora
  const leaves = [...p.leaves.map((x) => Math.min(x, t)).filter((x) => t - x < WINDOW_MS), t].slice(-20);
  const punished = leaves.length > XP_RULES.leavesForgiven;
  const blockedUntil = punished ? t + TIMEOUT_MS : p.blockedUntil;
  return {
    ...p, xp: next, leaves, blockedUntil,
    history: addHistory(p.history, { at: t, result: 'leave', xp: next - p.xp }),
    pending: mergePending(p.pending, { kind: 'leave', lost: p.xp - next, fromLevel: level, toLevel: level, warning: !punished, blockedUntil: punished ? blockedUntil : 0 }),
  };
}

export interface MatchBlock {
  blocked: boolean;
  /** ms que faltam (0 se livre); nunca mais que o castigo, mesmo se o relógio mudar */
  msLeft: number;
}

/** Pode iniciar partida agora? Puro. */
export function matchBlockOf(p: Progress, now = new Date()): MatchBlock {
  const msLeft = Math.min(TIMEOUT_MS, Math.max(0, p.blockedUntil - now.getTime()));
  return { blocked: msLeft > 0, msLeft };
}

/** Para o lobby: travar JOGAR/INICIAR/entrar em sala e mostrar a contagem. */
export function matchBlock(kv: KV | null = storage(), now = new Date()): MatchBlock {
  const p = loadProgress(kv);
  // relógio voltou para trás depois do castigo: encurta o fim salvo para no máximo o castigo a partir de agora
  if (p.blockedUntil - now.getTime() > TIMEOUT_MS) saveProgress({ ...p, blockedUntil: now.getTime() + TIMEOUT_MS }, kv);
  return matchBlockOf(p, now);
}

/** "4:59" */
export function formatCountdown(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Chamar quando a partida termina normalmente. */
export function reportMatchEnd(report: MatchReport, kv: KV | null = storage(), now = new Date()): Progress {
  const p = applyMatch(loadProgress(kv), report, now);
  saveProgress(p, kv);
  return p;
}

/** Chamar quando o jogador sai de uma partida em andamento (menu, fechar aba). */
export function reportLeave(kv: KV | null = storage(), now = new Date()): Progress {
  const p = applyLeave(loadProgress(kv), now);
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
