// Tela de "subiu de patente" e aviso de XP ganho/perdido, mostrada quando o jogador volta ao lobby.
// Monta e limpa a si mesma; textos entram por textContent.

import { RANKS } from './ranks';
import { rankBadge } from './insignia';
import { loadProgress, takePending, type LeaveNotice, type PendingEvent } from './store';
import { PERF_KEYS, PERF_LABELS, rankInfo, XP_RULES } from './xp';

const CSS = `
.sfbr-rk-veil{position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:radial-gradient(ellipse at center,rgba(20,16,8,.72),rgba(0,0,0,.92));
  font-family:'Chakra Petch',system-ui,sans-serif;color:#f3ede2;animation:sfbr-rk-in .35s ease-out}
.sfbr-rk-card{display:grid;justify-items:center;gap:10px;padding:30px 46px 26px;min-width:340px;text-align:center;background:rgba(14,16,18,.92);
  border-top:2px solid #f2b233;clip-path:polygon(0 0,100% 0,100% calc(100% - 16px),calc(100% - 16px) 100%,0 100%)}
.sfbr-rk-kicker{font-size:13px;letter-spacing:.3em;color:#f2b233}
.sfbr-rk-badge{filter:drop-shadow(0 0 22px rgba(242,178,51,.55));animation:sfbr-rk-pop .7s cubic-bezier(.2,1.6,.4,1) both .15s}
.sfbr-rk-name{font-size:26px;font-weight:700;letter-spacing:.04em}
.sfbr-rk-lv{font-size:12px;letter-spacing:.2em;color:#a8a294}
.sfbr-rk-xp{font-size:15px;color:#7fd06b;font-variant-numeric:tabular-nums}
.sfbr-rk-xp.bad{color:#ff6a3d}
.sfbr-rk-row{font-size:12px;color:#a8a294}
.sfbr-rk-warn{max-width:320px;font-size:13px;color:#ffcf6b;line-height:1.4}
.sfbr-rk-bar{width:260px;height:6px;background:rgba(255,255,255,.12)}
.sfbr-rk-bar i{display:block;height:100%;background:#f2b233;width:var(--x);transition:width .9s ease-out}
.sfbr-rk-ok{margin-top:8px;padding:10px 34px;border:0;background:#f2b233;color:#15130f;font:inherit;font-weight:700;letter-spacing:.12em;cursor:pointer;
  clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}
.sfbr-rk-veil.small{background:transparent;pointer-events:none;place-items:start center;padding-top:90px}
.sfbr-rk-veil.small .sfbr-rk-card{pointer-events:auto;padding:16px 26px;min-width:300px}
@keyframes sfbr-rk-in{from{opacity:0}}
@keyframes sfbr-rk-pop{from{transform:scale(.3) rotate(-12deg);opacity:0}}
@media (prefers-reduced-motion:reduce){.sfbr-rk-veil,.sfbr-rk-badge{animation:none}.sfbr-rk-bar i{transition:none}}
`;

function ensureStyle(doc: Document): void {
  if (doc.getElementById('sfbr-rk-style')) return;
  const st = doc.createElement('style');
  st.id = 'sfbr-rk-style';
  st.textContent = CSS;
  doc.head.append(st);
}

function el(doc: Document, tag: string, cls: string, text = ''): HTMLElement {
  const e = doc.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function leaveWarn(doc: Document, n: LeaveNotice): HTMLElement {
  const mins = XP_RULES.leaveTimeoutMinutes;
  return el(doc, 'div', 'sfbr-rk-warn', n.blockedUntil > 0
    ? `Castigo: ${mins} minutos sem poder iniciar partida.`
    : `Desta vez passa. Se abandonar de novo nas próximas ${XP_RULES.leaveWindowHours} horas, fica ${mins} minutos sem poder iniciar partida.`);
}

const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR');

let closeActive: (() => void) | null = null;

/** Mostra um acontecimento (um por vez: o anterior fecha). Devolve uma função que fecha na hora. */
export function showEvent(host: HTMLElement, ev: PendingEvent, xpNow: number): () => void {
  closeActive?.();
  const doc = host.ownerDocument;
  const prevFocus = doc.activeElement as HTMLElement | null;
  ensureStyle(doc);
  const promoted = ev.toLevel > ev.fromLevel;
  const veil = el(doc, 'div', `sfbr-rk-veil${promoted ? '' : ' small'}`);
  veil.setAttribute('role', promoted ? 'dialog' : 'status');
  if (promoted) veil.setAttribute('aria-modal', 'true');
  veil.setAttribute('aria-label', promoted ? 'Nova patente' : 'Resultado da partida');
  const card = el(doc, 'div', 'sfbr-rk-card');
  veil.append(card);

  const info = rankInfo(xpNow);
  if (promoted) {
    const r = RANKS[ev.toLevel - 1];
    const badge = el(doc, 'div', 'sfbr-rk-badge');
    badge.innerHTML = rankBadge(r.level, 132); // SVG gerado pelo código, sem texto do usuário
    card.append(el(doc, 'div', 'sfbr-rk-kicker', 'NOVA PATENTE'), badge, el(doc, 'div', 'sfbr-rk-name', r.name), el(doc, 'div', 'sfbr-rk-lv', `PATENTE ${r.level} DE ${RANKS.length}`));
  } else {
    card.append(el(doc, 'div', 'sfbr-rk-kicker', ev.kind === 'leave' ? 'PARTIDA ABANDONADA' : 'FIM DE PARTIDA'));
  }
  if (ev.kind === 'match') {
    card.append(el(doc, 'div', 'sfbr-rk-xp', `+${fmt(ev.xp.total)} XP`));
    const parts = [`tempo ${fmt(ev.xp.base)}`];
    for (const k of PERF_KEYS) if (ev.xp.perf[k] > 0) parts.push(`${PERF_LABELS[k].toLowerCase()} ${fmt(ev.xp.perf[k])}`);
    const raw = PERF_KEYS.reduce((a, k) => a + ev.xp.perf[k], 0);
    if (raw === 0 && ev.xp.bonus > 0) parts.push(`desempenho ${fmt(ev.xp.bonus)}`); // dado salvo antes do detalhe
    else if (raw > ev.xp.bonus) parts.push(`bônus limitado a ${fmt(XP_RULES.maxBonus)} por partida`);
    if (ev.xp.firstWin) parts.push(`1ª vitória do dia ×${XP_RULES.firstWinMultiplier}`);
    card.append(el(doc, 'div', 'sfbr-rk-row', parts.join(' · ')));
  } else {
    card.append(el(doc, 'div', ev.lost > 0 ? 'sfbr-rk-xp bad' : 'sfbr-rk-row', ev.lost > 0 ? `−${fmt(ev.lost)} XP` : 'Nenhum XP perdido'));
    card.append(el(doc, 'div', 'sfbr-rk-row', ev.lost > 0 ? 'Sair no meio da partida tira XP. A patente não cai.' : 'Você já está no começo da patente: nada a perder.'));
    card.append(leaveWarn(doc, ev));
  }
  if (ev.kind === 'match' && ev.leave) {
    card.append(el(doc, 'div', 'sfbr-rk-row', `Antes desta partida você abandonou outra: −${fmt(ev.leave.lost)} XP.`), leaveWarn(doc, ev.leave));
  }
  const bar = el(doc, 'div', 'sfbr-rk-bar');
  const fill = el(doc, 'i', '');
  fill.style.setProperty('--x', '0%');
  bar.append(fill);
  card.append(bar, el(doc, 'div', 'sfbr-rk-row', info.next ? `faltam ${fmt(info.xpToNext)} XP para ${info.next.name}` : 'Patente máxima'));

  let timer = 0, raf = 0, closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (closeActive === close) closeActive = null;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    doc.removeEventListener('keydown', onKey, true);
    veil.remove();
    if (promoted && prevFocus?.isConnected) prevFocus.focus();
  };
  // só a tela de subida (modal) segura o teclado; o aviso pequeno não atrapalha o lobby
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); (card.querySelector('button') as HTMLButtonElement).focus(); } // foco preso no CONTINUAR
  };
  if (promoted) {
    const ok = el(doc, 'button', 'sfbr-rk-ok', 'CONTINUAR') as HTMLButtonElement;
    ok.type = 'button';
    ok.addEventListener('click', close);
    card.append(ok);
  } else {
    veil.addEventListener('click', close);
    timer = window.setTimeout(close, ev.kind === 'leave' || (ev.kind === 'match' && ev.leave) ? 9000 : 5000); // aviso de castigo fica mais tempo
  }
  if (promoted) doc.addEventListener('keydown', onKey, true);
  host.append(veil);
  closeActive = close;
  // barra anima do zero até o valor atual
  raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => fill.style.setProperty('--x', `${(info.progress * 100).toFixed(1)}%`)); });
  if (promoted) (card.querySelector('button') as HTMLButtonElement).focus();
  return close;
}

/** Se a última partida deixou algo para mostrar (subida, XP ganho, abandono), mostra uma vez. */
export function showPendingRankUp(host: HTMLElement): void {
  const ev = takePending();
  if (ev) showEvent(host, ev, loadProgress().xp);
}
