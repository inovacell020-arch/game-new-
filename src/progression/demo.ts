// Página de teste das patentes: tabela das 90 insígnias e simulador de partida.

import { RANKS, XP_RULES, formatCountdown, matchBlock, newProgress, loadProgress, rankBadge, rankInfo, reportLeave, reportMatchEnd, saveProgress, showPendingRankUp, type MatchResult } from './index';

const css = `
:root{--ink:#f3ede2;--muted:#a8a294;--accent:#f2b233;--line:rgba(255,255,255,.14)}
*{box-sizing:border-box}
body{margin:0;background:#0b0c0d linear-gradient(180deg,#14181d,#0d0f11 60%,#17120e);color:var(--ink);font-family:'Chakra Petch',system-ui,sans-serif;min-height:100vh}
main{max-width:1180px;margin:0 auto;padding:24px}
h1{margin:0 0 4px;letter-spacing:.06em}h1 span{color:var(--accent)}
.sub{color:var(--muted);margin:0 0 18px}
.me{display:flex;gap:18px;align-items:center;padding:16px 20px;background:rgba(14,16,18,.88);border-top:2px solid var(--accent);margin-bottom:12px}
.me .bar{width:280px;height:6px;background:rgba(255,255,255,.12)}.me .bar i{display:block;height:100%;background:var(--accent)}
.me b{font-size:20px}.me small{color:var(--muted);display:block}
.sim{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}
.sim button{font:inherit;color:var(--ink);background:rgba(255,255,255,.06);border:1px solid var(--line);padding:8px 14px;cursor:pointer}
.block{color:#ffcf6b;margin:0 0 12px;min-height:1.2em}
.sim button:disabled{opacity:.4;cursor:not-allowed}
.sim button:hover{background:rgba(255,255,255,.12)}.sim .leave{border-color:#ff6a3d;color:#ffb39c}
.sim label{display:flex;align-items:center;gap:6px;color:var(--muted)}
.sim input{width:70px;font:inherit;background:#111;color:var(--ink);border:1px solid var(--line);padding:6px}
.rules{color:var(--muted);font-size:13px;margin:0 0 22px;line-height:1.6}
h2{font-size:14px;letter-spacing:.2em;color:var(--accent);margin:22px 0 10px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px}
.cell{display:flex;gap:10px;align-items:center;padding:8px;background:rgba(255,255,255,.04);border-top:1px solid var(--line)}
.cell.cur{outline:2px solid var(--accent)}
.cell div{display:grid;gap:2px;font-size:12px}.cell b{font-size:12.5px}.cell span{color:var(--muted);font-variant-numeric:tabular-nums}
`;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const root = document.getElementById('patentes')!;
const style = document.createElement('style');
style.textContent = css;
document.head.append(style);

function t(tag: string, cls = '', text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

let tick = 0;

function render(): void {
  clearInterval(tick);
  const p = loadProgress();
  const info = rankInfo(p.xp);
  root.replaceChildren();
  const h1 = t('h1', '', 'PATENTES ');
  h1.append(t('span', '', 'STRIKE FORCE BR'));
  root.append(h1, t('p', 'sub', `90 patentes. XP total de ${fmt(p.xp)}.`));

  const me = t('section', 'me');
  me.setAttribute('aria-label', 'Sua patente');
  const badge = t('div');
  badge.innerHTML = rankBadge(info.level, 72);
  const who = t('div');
  const bar = t('div', 'bar'), fill = t('i');
  fill.style.width = `${(info.progress * 100).toFixed(1)}%`;
  bar.append(fill);
  who.append(t('small', '', `PATENTE ${info.level}`), t('b', 'rank-name', info.name), bar,
    t('small', '', info.next ? `${fmt(info.xpToNext)} XP para ${info.next.name}` : 'Patente máxima'));
  me.append(badge, who);
  root.append(me);
  const block = t('p', 'block');
  block.setAttribute('role', 'status');
  root.append(block);

  const sim = t('div', 'sim');
  const minutes = document.createElement('input');
  minutes.type = 'number'; minutes.min = '0'; minutes.max = '60'; minutes.value = '15';
  const kills = document.createElement('input');
  kills.type = 'number'; kills.min = '0'; kills.max = '99'; kills.value = '8';
  const lm = t('label', '', 'Minutos'); lm.append(minutes);
  const lk = t('label', '', 'Abates'); lk.append(kills);
  const heads = document.createElement('input');
  heads.type = 'number'; heads.min = '0'; heads.max = '99'; heads.value = '3';
  const lh = t('label', '', 'Na cabeça'); lh.append(heads);
  const acc = document.createElement('input');
  acc.type = 'number'; acc.min = '0'; acc.max = '100'; acc.value = '35';
  const la = t('label', '', 'Precisão %'); la.append(acc);
  const place = document.createElement('input');
  place.type = 'number'; place.min = '1'; place.max = '10'; place.value = '2';
  const lp = t('label', '', 'Posição (de 10)'); lp.append(place);
  const play = (result: MatchResult) => () => {
    reportMatchEnd({ result, secondsPlayed: Number(minutes.value) * 60, kills: Number(kills.value), headshots: Number(heads.value),
      objectives: 0, shotsFired: 100, shotsHit: Number(acc.value), place: Number(place.value), players: 10 });
    render(); showPendingRankUp(document.body);
  };
  const btn = (label: string, fn: () => void, cls = '') => { const b = t('button', cls, label) as HTMLButtonElement; b.type = 'button'; b.onclick = fn; return b; };
  const playBtns = [btn('Vitória', play('win')), btn('Empate', play('draw')), btn('Derrota', play('loss')),
    btn('Abandonar partida', () => { reportLeave(); render(); showPendingRankUp(document.body); }, 'leave')];
  // castigo: sem iniciar partida enquanto conta
  const upd = () => {
    const b = matchBlock();
    block.textContent = b.blocked ? `Castigo por abandono: pode iniciar partida de novo em ${formatCountdown(b.msLeft)}` : '';
    for (const x of playBtns) (x as HTMLButtonElement).disabled = b.blocked;
  };
  sim.append(lm, lk, lh, la, lp, ...playBtns,
    btn('+500.000 XP (teste)', () => { const q = loadProgress(); const before = rankInfo(q.xp).level; q.xp += 500_000;
      q.pending = { kind: 'match', xp: { base: 500_000, bonus: 0, total: 500_000, firstWin: false, perf: { kills: 0, assists: 0, headshots: 0, objectives: 0, accuracy: 0, place: 0 } }, fromLevel: before, toLevel: rankInfo(q.xp).level };
      saveProgress(q); render(); showPendingRankUp(document.body); }),
    btn('Zerar', () => { saveProgress(newProgress()); render(); }));
  root.append(sim);
  upd();
  tick = window.setInterval(upd, 1000);

  root.append(t('p', 'rules',
    `XP por partida: ${XP_RULES.perMinute} por minuto (até ${XP_RULES.maxMinutes} min) × vitória 1 / empate 0,75 / derrota 0,5. `
    + `Desempenho: ${XP_RULES.perKill} por abate, +${XP_RULES.perHeadshot} se na cabeça, ${XP_RULES.perAssist} por assistência, ${XP_RULES.perObjective} por objetivo, `
    + `precisão até ${XP_RULES.maxAccuracy} (com ${XP_RULES.minShotsForAccuracy}+ tiros), 1º do placar ${XP_RULES.mvp} e 2º/3º ${XP_RULES.top3} (total até ${XP_RULES.maxBonus}). Primeira vitória do dia: tempo ×${XP_RULES.firstWinMultiplier}. `
    + `Abandonar: não ganha nada e perde ${XP_RULES.leavePenalty} XP, sem cair de patente. O 1º abandono em ${XP_RULES.leaveWindowHours} h só gera aviso; `
    + `do 2º em diante, ${XP_RULES.leaveTimeoutMinutes} minutos sem poder iniciar partida.`));

  let group = '';
  let grid: HTMLElement | null = null;
  for (const r of RANKS) {
    const g = r.level <= 60 ? 'PATENTES 1–60' : r.name.split(' · ')[1].toUpperCase();
    if (g !== group) { group = g; root.append(t('h2', '', g)); grid = t('div', 'grid'); root.append(grid); }
    const cell = t('div', `cell${r.level === info.level ? ' cur' : ''}`);
    const b = t('div'); b.innerHTML = rankBadge(r.level, 44);
    const txt = t('div');
    txt.append(t('b', '', `${r.level}. ${r.name.split(' · ')[0]}`), t('span', '', `${fmt(r.xp)} XP`));
    cell.append(b, txt);
    grid!.append(cell);
  }
}

render();
showPendingRankUp(document.body);
