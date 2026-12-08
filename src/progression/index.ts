// Patentes e XP do Strike Force BR. Sem three.js: pode ser usado no lobby e no jogo.
export { RANKS, MAX_LEVEL, SQUADS, type Rank, type Tier } from './ranks';
export { XP_RULES, PERF_KEYS, PERF_LABELS, matchXp, rankForXp, rankInfo, xpAfterLeave, type MatchReport, type MatchResult, type MatchXp, type Perf, type RankInfo } from './xp';
export { matchBlock, matchBlockOf, formatCountdown, type MatchBlock, type LeaveNotice } from './store';
export { PROGRESS_KEY, HISTORY_MAX, newProgress, lastMatch, matchHistory, statsOf, loadProgress, saveProgress, reportMatchEnd, reportLeave, takePending, applyMatch, applyLeave, parseProgress, type Progress, type PendingEvent, type HistoryEntry, type MatchStats } from './store';
export { rankBadge } from './insignia';
export { showEvent, showPendingRankUp } from './rankUp';
