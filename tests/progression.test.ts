import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, RANKS } from '../src/progression/ranks';
import { matchXp, rankForXp, rankInfo, xpAfterLeave, XP_RULES } from '../src/progression/xp';
import { applyLeave, applyMatch, mergePending, dayKey, loadProgress, parseProgress, PROGRESS_KEY, reportLeave, reportMatchEnd, takePending } from '../src/progression/store';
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
    expect(matchXp({ result: 'win', secondsPlayed: 900, kills: 8 }, false)).toEqual({ base: 900, bonus: 80, firstWin: false, total: 980 });
  });
  it('derrota paga metade, empate 3/4', () => {
    expect(matchXp({ result: 'loss', secondsPlayed: 900 }, true).base).toBe(450);
    expect(matchXp({ result: 'draw', secondsPlayed: 900 }, true).base).toBe(675);
  });
  it('primeira vitória do dia dobra só a parte do tempo', () => {
    const x = matchXp({ result: 'win', secondsPlayed: 600, kills: 3 }, true);
    expect(x).toEqual({ base: 1200, bonus: 30, firstWin: true, total: 1230 });
  });
  it('tempo e bônus têm teto; entrada ruim não gera XP', () => {
    expect(matchXp({ result: 'win', secondsPlayed: 3 * 3600 }, false).base).toBe(XP_RULES.maxMinutes * XP_RULES.perMinute);
    expect(matchXp({ result: 'win', secondsPlayed: 60, kills: 999, objectives: 99 }, false).bonus).toBe(XP_RULES.maxBonus);
    expect(matchXp({ result: 'win', secondsPlayed: -50, kills: -3 }, false).total).toBe(0);
    expect(matchXp({ result: 'win', secondsPlayed: Number.NaN, kills: Number.POSITIVE_INFINITY }, false).total).toBe(0);
    expect(matchXp({ result: 'bogus' as never, secondsPlayed: 900 }, false).base).toBe(0);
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
    const p = applyLeave({ xp: 1000, firstWinDay: '', pending: null });
    expect(p.xp).toBe(700);
    expect(p.pending).toEqual({ kind: 'leave', lost: 300, fromLevel: 2, toLevel: 2 });
  });
});

describe('progresso salvo', () => {
  const day = new Date(2026, 11, 8, 15);
  it('fim de partida soma XP, marca subida e a 1ª vitória do dia', () => {
    const p = applyMatch({ xp: 0, firstWinDay: '', pending: null }, { result: 'win', secondsPlayed: 900, kills: 8 }, day);
    expect(p.xp).toBe(1880);
    expect(p.firstWinDay).toBe('2026-12-08');
    expect(p.pending).toMatchObject({ kind: 'match', fromLevel: 1, toLevel: 3 });
    const again = applyMatch({ ...p, pending: null }, { result: 'win', secondsPlayed: 900 }, day);
    expect(again.pending?.kind === 'match' && again.pending.xp.firstWin).toBe(false);
    const nextDay = applyMatch({ ...again, pending: null }, { result: 'win', secondsPlayed: 900 }, new Date(2026, 11, 9, 1));
    expect(nextDay.pending?.kind === 'match' && nextDay.pending.xp.firstWin).toBe(true);
  });
  it('derrota não gasta a 1ª vitória do dia', () => {
    const p = applyMatch({ xp: 0, firstWinDay: '', pending: null }, { result: 'loss', secondsPlayed: 900 }, day);
    expect(p.firstWinDay).toBe('');
  });
  it('dado estragado volta ao padrão', () => {
    for (const raw of [null, '', '{', 'null', '5', '"x"', '{"xp":-3}', '{"xp":"9"}', '{"xp":1e999}'])
      expect(parseProgress(raw).xp).toBe(0);
    expect(parseProgress('{"xp":1234.9,"firstWinDay":"ontem","pending":{"kind":"leave","lost":1,"fromLevel":0,"toLevel":2}}'))
      .toEqual({ xp: 1234, firstWinDay: '', pending: null });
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
    let p = applyMatch({ xp: 600, firstWinDay: '2026-12-08', pending: null }, { result: 'win', secondsPlayed: 300 }, day); // 900: sobe 1→2
    p = applyLeave(p);
    expect(p.pending).toEqual({ kind: 'leave', lost: 200, fromLevel: 1, toLevel: 2 });
    let q = applyMatch({ xp: 0, firstWinDay: '', pending: null }, { result: 'win', secondsPlayed: 600 }, day);
    q = applyMatch(q, { result: 'loss', secondsPlayed: 600, kills: 2 }, day);
    expect(q.pending).toMatchObject({ kind: 'match', fromLevel: 1, xp: { base: 1500, bonus: 20, total: 1520, firstWin: true } });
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
