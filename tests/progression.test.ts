import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, RANKS } from '../src/progression/ranks';
import { matchXp, PERF_KEYS, rankForXp, rankInfo, xpAfterLeave, XP_RULES } from '../src/progression/xp';
import { applyLeave, applyMatch, formatCountdown, matchBlock, matchBlockOf, newProgress, HISTORY_MAX, lastMatch, matchHistory, mergePending, statsOf, dayKey, loadProgress, parseProgress, PROGRESS_KEY, reportLeave, reportMatchEnd, takePending } from '../src/progression/store';
import { rankBadge } from '../src/progression/insignia';

function memKV(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

describe('patentes', () => {
  it('tem 90, nomes únicos e XP sempre subindo', () => {
    expect(RANKS).toHaveLength(90);
    expect(MAX_LEVEL).toBe(90);
    expect(new Set(RANKS.map((r) => r.name)).size).toBe(90);
    RANKS.forEach((r, i) => { expect(r.level).toBe(i + 1); if (i) expect(r.xp).toBeGreaterThan(RANKS[i - 1].xp); });
  });
  it('segue a curva de referência', () => {
    expect(RANKS[0].xp).toBe(0);
    expect(RANKS[1].xp).toBe(700);
    expect(RANKS[9].xp).toBe(18_800);
    expect(RANKS[59].xp).toBe(6_000_000);
    expect(RANKS[60].xp).toBe(6_568_200);
    expect(RANKS[89].xp).toBe(23_046_000);
  });
  it('acha a patente pelo XP nas bordas', () => {
    expect(rankForXp(0).level).toBe(1);
    expect(rankForXp(699).level).toBe(1);
    expect(rankForXp(700).level).toBe(2);
    expect(rankForXp(6_000_000).level).toBe(60);
    expect(rankForXp(1e12).level).toBe(90);
    for (const r of RANKS) expect(rankForXp(r.xp).level).toBe(r.level);
  });
  it('rankInfo: progresso, falta e última patente', () => {
    const i = rankInfo(350);
    expect(i.level).toBe(1);
    expect(i.progress).toBeCloseTo(0.5);
    expect(i.xpToNext).toBe(350);
    expect(i.next?.level).toBe(2);
    const top = rankInfo(30_000_000);
    expect(top.level).toBe(90);
    expect(top.progress).toBe(1);
    expect(top.xpToNext).toBe(0);
    expect(top.next).toBeNull();
    expect(rankInfo(Number.NaN).level).toBe(1);
    expect(rankInfo(-5).level).toBe(1);
  });
});

describe('XP da partida', () => {
  it('vitória de 15 min com 8 abates', () => {
    expect(matchXp({ result: 'win', secondsPlayed: 900, kills: 8 }, false)).toMatchObject({ base: 900, bonus: 80, firstWin: false, total: 980 });
  });
  it('derrota paga metade, empate 3/4', () => {
    expect(matchXp({ result: 'loss', secondsPlayed: 900 }, true).base).toBe(450);
    expect(matchXp({ result: 'draw', secondsPlayed: 900 }, true).base).toBe(675);
  });
  it('primeira vitória do dia dobra só a parte do tempo', () => {
    const x = matchXp({ result: 'win', secondsPlayed: 600, kills: 3 }, true);
    expect(x).toMatchObject({ base: 1200, bonus: 30, firstWin: true, total: 1230 });
  });
  it('tempo e bônus têm teto; entrada ruim não gera XP', () => {
    expect(matchXp({ result: 'win', secondsPlayed: 3 * 3600 }, false).base).toBe(XP_RULES.maxMinutes * XP_RULES.perMinute);
    expect(matchXp({ result: 'win', secondsPlayed: 60, kills: 999, objectives: 99 }, false).bonus).toBe(XP_RULES.maxBonus);
    expect(matchXp({ result: 'win', secondsPlayed: -50, kills: -3 }, false).total).toBe(0);
    expect(matchXp({ result: 'win', secondsPlayed: Number.NaN, kills: Number.POSITIVE_INFINITY }, false).total).toBe(0);
    expect(matchXp({ result: 'bogus' as never, secondsPlayed: 900 }, false).base).toBe(0);
  });
});

describe('XP por desempenho', () => {
  const full = { result: 'win' as const, secondsPlayed: 600, kills: 12, assists: 4, headshots: 5, objectives: 1, shotsFired: 200, shotsHit: 70, place: 1, players: 10 };
  it('cada parte conta e o bônus soma', () => {
    const x = matchXp(full, false);
    expect(x.perf).toEqual({ kills: 120, assists: 20, headshots: 25, objectives: 50, accuracy: 35, place: XP_RULES.mvp });
    expect(x.bonus).toBe(350);
    expect(x.total).toBe(600 + 350);
  });
  it('2º e 3º ganham menos que o MVP; 4º nada; precisa de 4+ jogadores', () => {
    expect(matchXp({ ...full, place: 3 }, false).perf.place).toBe(XP_RULES.top3);
    expect(matchXp({ ...full, place: 4 }, false).perf.place).toBe(0);
    expect(matchXp({ ...full, place: 1, players: 3 }, false).perf.place).toBe(0);
    expect(matchXp({ ...full, place: 11 }, false).perf.place).toBe(0);
  });
  it('precisão só com tiros suficientes; acertos não passam dos tiros; cabeça não passa dos abates', () => {
    expect(matchXp({ ...full, shotsFired: 10, shotsHit: 10 }, false).perf.accuracy).toBe(0);
    expect(matchXp({ ...full, shotsFired: 40, shotsHit: 400 }, false).perf.accuracy).toBe(XP_RULES.maxAccuracy);
    expect(matchXp({ ...full, kills: 2, headshots: 50 }, false).perf.headshots).toBe(2 * XP_RULES.perHeadshot);
  });
  it('bônus tem teto', () => {
    expect(matchXp({ ...full, kills: 200 }, false).bonus).toBe(XP_RULES.maxBonus);
  });
  it('perf tem todas as partes', () => expect(Object.keys(matchXp(full, false).perf).sort()).toEqual([...PERF_KEYS].sort()));
});

describe('histórico', () => {
  const day = new Date(2026, 11, 8, 15);
  it('guarda partidas e abandonos, mais recente primeiro, até o limite', () => {
    const kv = memKV();
    for (let i = 0; i < HISTORY_MAX + 3; i++) reportMatchEnd({ result: 'loss', secondsPlayed: 600, kills: i }, kv, day);
    reportLeave(kv);
    const h = matchHistory(undefined, kv);
    expect(h).toHaveLength(HISTORY_MAX);
    expect(h[0]).toMatchObject({ result: 'leave', xp: -450 });
    expect(h[0].detail).toBeUndefined();
    expect(h[1].detail?.stats.kills).toBe(HISTORY_MAX + 2);
    expect(matchHistory(3, kv)).toHaveLength(3);
    expect(lastMatch(kv)?.result).toBe('leave');
    expect(lastMatch(memKV())).toBeNull();
  });
  it('detalhe da partida volta igual depois de salvar', () => {
    const kv = memKV();
    reportMatchEnd({ result: 'win', secondsPlayed: 900, kills: 5, headshots: 2, shotsFired: 50, shotsHit: 20, place: 2, players: 8 }, kv, day);
    const e = lastMatch(kv)!;
    expect(e.detail?.stats).toEqual({ secondsPlayed: 900, kills: 5, assists: 0, headshots: 2, objectives: 0, accuracyPct: 40, place: 2, players: 8 });
    expect(e.detail?.xp.perf.place).toBe(XP_RULES.top3);
    expect(e.xp).toBe(e.detail?.xp.total);
  });
  it('resultado desconhecido vira derrota e fica no histórico', () => {
    const p = applyMatch({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 }, { result: 'victory' as never, secondsPlayed: 600 }, day);
    expect(p.history[0]).toMatchObject({ result: 'loss', xp: 300 });
    expect(parseProgress(JSON.stringify(p)).history).toHaveLength(1);
  });
  it('statsOf limpa entrada ruim', () => {
    expect(statsOf({ result: 'win', secondsPlayed: Number.NaN, kills: -1, shotsFired: 5, place: 9, players: 4 }))
      .toEqual({ secondsPlayed: 0, kills: 0, assists: 0, headshots: 0, objectives: 0, accuracyPct: null, place: null, players: 4 });
  });
  it('save antigo (sem histórico e sem perf) carrega', () => {
    const p = parseProgress('{"xp":900,"firstWinDay":"2026-12-08","pending":{"kind":"match","xp":{"base":900,"bonus":0,"total":900,"firstWin":true},"fromLevel":1,"toLevel":2}}');
    expect(p.history).toEqual([]);
    expect(p.pending?.kind === 'match' && p.pending.xp.perf.kills).toBe(0);
    expect(parseProgress('{"xp":1,"history":[{"at":1,"xp":5,"result":"bogus"},null,{"at":2,"xp":-9,"result":"leave"}]}').history)
      .toEqual([{ at: 2, xp: -9, result: 'leave' }]);
  });
});

describe('castigo por abandonar', () => {
  const t0 = new Date(2026, 11, 8, 20, 0, 0);
  const at = (min: number) => new Date(t0.getTime() + min * 60_000);
  const MIN5 = XP_RULES.leaveTimeoutMinutes * 60_000;
  it('1º abandono só avisa; 2º trava 5 minutos', () => {
    let p = applyLeave({ ...newProgress(), xp: 10_000 }, t0);
    expect(p.pending).toMatchObject({ kind: 'leave', warning: true, blockedUntil: 0 });
    expect(matchBlockOf(p, t0)).toEqual({ blocked: false, msLeft: 0 });
    p = applyLeave({ ...p, pending: null }, at(30));
    expect(p.pending).toMatchObject({ kind: 'leave', warning: false, blockedUntil: at(30).getTime() + MIN5 });
    expect(matchBlockOf(p, at(30))).toEqual({ blocked: true, msLeft: MIN5 });
    expect(matchBlockOf(p, at(33)).msLeft).toBe(2 * 60_000);
    expect(matchBlockOf(p, at(35)).blocked).toBe(false);
    p = applyLeave({ ...p, pending: null }, at(40)); // 3º também castiga
    expect(matchBlockOf(p, at(40)).blocked).toBe(true);
  });
  it('perde XP mesmo no abandono perdoado', () => {
    expect(applyLeave({ ...newProgress(), xp: 10_000 }, t0).xp).toBe(10_000 - XP_RULES.leavePenalty);
  });
  it('depois de 24 h sem abandonar, volta a ter um perdão', () => {
    let p = applyLeave(newProgress(), t0);
    p = applyLeave(p, at(XP_RULES.leaveWindowHours * 60 + 1));
    expect(p.pending).toMatchObject({ warning: true });
    expect(p.leaves).toHaveLength(1);
  });
  it('relógio mexido não aumenta nem trava para sempre', () => {
    const p = { ...newProgress(), blockedUntil: t0.getTime() + 999 * 60_000 };
    expect(matchBlockOf(p, t0).msLeft).toBe(MIN5);
    const back = applyLeave(applyLeave(newProgress(), at(60)), t0); // 2º abandono com relógio atrasado
    expect(back.pending).toMatchObject({ warning: false });
  });
  it('salva e lê o castigo; matchBlock pelo armazenamento', () => {
    const kv = memKV();
    reportLeave(kv, t0);
    reportLeave(kv, at(1));
    expect(matchBlock(kv, at(2))).toEqual({ blocked: true, msLeft: 4 * 60_000 });
    expect(parseProgress('{"leaves":[1,"x",-5],"blockedUntil":"9"}')).toMatchObject({ leaves: [1], blockedUntil: 0 });
  });
  it('fim de partida não apaga o castigo', () => {
    const p = applyLeave(applyLeave(newProgress(), t0), at(1));
    expect(applyMatch(p, { result: 'win', secondsPlayed: 60 }, at(2)).blockedUntil).toBe(p.blockedUntil);
  });
  it('relógio atrasado depois do castigo: encurta e salva, não trava horas', () => {
    const kv = memKV();
    reportLeave(kv, t0);
    reportLeave(kv, at(1)); // castigo até at(6)
    const back = at(-120);
    expect(matchBlock(kv, back)).toEqual({ blocked: true, msLeft: MIN5 });
    expect(matchBlock(kv, new Date(back.getTime() + MIN5)).blocked).toBe(false);
  });
  it('abandono salvo pela versão antiga (sem aviso) vira aviso, não castigo', () => {
    const p = parseProgress('{"xp":5,"pending":{"kind":"leave","lost":450,"fromLevel":3,"toLevel":3}}');
    expect(p.pending).toMatchObject({ kind: 'leave', warning: true, blockedUntil: 0 });
  });
  it('partida depois de abandono não visto guarda o aviso', () => {
    let p = applyLeave({ ...newProgress(), xp: 5000 }, t0);
    p = applyMatch(p, { result: 'win', secondsPlayed: 600 }, at(20));
    expect(p.pending).toMatchObject({ kind: 'match', leave: { lost: 450, warning: true, blockedUntil: 0 } });
    expect(parseProgress(JSON.stringify(p)).pending).toEqual(p.pending);
    expect(applyMatch(p, { result: 'loss', secondsPlayed: 60 }, at(30)).pending).toMatchObject({ leave: { lost: 450 } });
  });
  it('formatCountdown', () => {
    expect(formatCountdown(MIN5)).toBe('5:00');
    expect(formatCountdown(61_000)).toBe('1:01');
    expect(formatCountdown(1)).toBe('0:01');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});

describe('abandono', () => {
  it('perde a multa', () => expect(xpAfterLeave(10_000)).toBe(10_000 - XP_RULES.leavePenalty));
  it('nunca cai de patente', () => {
    expect(xpAfterLeave(800)).toBe(700); // patente 2 começa em 700
    expect(xpAfterLeave(700)).toBe(700);
    expect(xpAfterLeave(0)).toBe(0);
  });
  it('applyLeave registra o perdido', () => {
    const p = applyLeave({ xp: 1000, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 });
    expect(p.xp).toBe(700);
    expect(p.pending).toEqual({ kind: 'leave', lost: 300, fromLevel: 2, toLevel: 2, warning: true, blockedUntil: 0 });
    expect(p.history[0]).toMatchObject({ result: 'leave', xp: -300 });
  });
});

describe('progresso salvo', () => {
  const day = new Date(2026, 11, 8, 15);
  it('fim de partida soma XP, marca subida e a 1ª vitória do dia', () => {
    const p = applyMatch({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 }, { result: 'win', secondsPlayed: 900, kills: 8 }, day);
    expect(p.xp).toBe(1880);
    expect(p.firstWinDay).toBe('2026-12-08');
    expect(p.pending).toMatchObject({ kind: 'match', fromLevel: 1, toLevel: 3 });
    const again = applyMatch({ ...p, pending: null }, { result: 'win', secondsPlayed: 900 }, day);
    expect(again.pending?.kind === 'match' && again.pending.xp.firstWin).toBe(false);
    const nextDay = applyMatch({ ...again, pending: null }, { result: 'win', secondsPlayed: 900 }, new Date(2026, 11, 9, 1));
    expect(nextDay.pending?.kind === 'match' && nextDay.pending.xp.firstWin).toBe(true);
  });
  it('derrota não gasta a 1ª vitória do dia', () => {
    const p = applyMatch({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 }, { result: 'loss', secondsPlayed: 900 }, day);
    expect(p.firstWinDay).toBe('');
  });
  it('dado estragado volta ao padrão', () => {
    for (const raw of [null, '', '{', 'null', '5', '"x"', '{"xp":-3}', '{"xp":"9"}', '{"xp":1e999}'])
      expect(parseProgress(raw).xp).toBe(0);
    expect(parseProgress('{"xp":1234.9,"firstWinDay":"ontem","pending":{"kind":"leave","lost":1,"fromLevel":0,"toLevel":2}}'))
      .toEqual({ xp: 1234, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 });
  });
  it('reportMatchEnd/reportLeave/takePending usando o armazenamento', () => {
    const kv = memKV();
    reportMatchEnd({ result: 'win', secondsPlayed: 900 }, kv, day);
    expect(loadProgress(kv).xp).toBe(1800);
    expect(takePending(kv)?.kind).toBe('match');
    expect(takePending(kv)).toBeNull(); // só mostra uma vez
    reportLeave(kv);
    expect(loadProgress(kv).xp).toBe(1400); // patente 3 começa em 1400, perdeu só 400
    expect(JSON.parse(kv.m.get(PROGRESS_KEY)!).pending.kind).toBe('leave');
  });
  it('armazenamento que falha não quebra', () => {
    const bad = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(loadProgress(bad).xp).toBe(0);
    expect(() => reportLeave(bad)).not.toThrow();
    expect(loadProgress(null).xp).toBe(0);
  });
  it('acontecimento não visto não se perde (subida + abandono, duas partidas)', () => {
    let p = applyMatch({ xp: 600, firstWinDay: '2026-12-08', pending: null, history: [], leaves: [], blockedUntil: 0 }, { result: 'win', secondsPlayed: 300 }, day); // 900: sobe 1→2
    p = applyLeave(p);
    expect(p.pending).toEqual({ kind: 'leave', lost: 200, fromLevel: 1, toLevel: 2, warning: true, blockedUntil: 0 });
    let q = applyMatch({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: 0 }, { result: 'win', secondsPlayed: 600 }, day);
    q = applyMatch(q, { result: 'loss', secondsPlayed: 600, kills: 2 }, day);
    expect(q.pending).toMatchObject({ kind: 'match', fromLevel: 1, xp: { base: 1500, bonus: 20, total: 1520, firstWin: true, perf: { kills: 20 } } });
    expect(mergePending(null, q.pending!)).toBe(q.pending);
  });
  it('dayKey usa a data local', () => expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05'));
});

describe('insígnias', () => {
  it('SVG válido para todas, com ids únicos e sem texto externo', () => {
    const ids = new Set<string>();
    for (const r of RANKS) {
      const s = rankBadge(r.level, 40);
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).toContain(`aria-label="Patente ${r.level}"`);
      const id = /id="([^"]+)"/.exec(s)![1];
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  });
  it('nível fora da faixa vira 1 ou 90', () => {
    expect(rankBadge(0)).toContain('Patente 1"');
    expect(rankBadge(500)).toContain('Patente 90"');
    expect(rankBadge(Number.NaN)).toContain('Patente 1"');
  });
});
