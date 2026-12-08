// Abertura com o nome do jogo, antes da tela de conta. Uma vez por sessão do navegador
// (voltar de uma partida não repete). Clique, toque ou tecla pula.

import { h } from '../lobby/dom';

const SEEN_KEY = 'sfbr-abertura-v1';
const LENGTH_MS = 3400;

function seen(): boolean { try { return sessionStorage.getItem(SEEN_KEY) === '1'; } catch { return false; } }
function markSeen(): void { try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* opcional */ } }

export function playIntro(root: HTMLElement): Promise<void> {
  if (seen()) return Promise.resolve();
  markSeen();
  return new Promise((resolve) => {
    const letters = (word: string, base: number) => h('span', { class: 'intro-word' },
      ...[...word].map((c, i) => h('i', { style: `--d:${base + i * 55}ms` }, c)));
    const el = h('div', { class: 'intro', role: 'img', 'aria-label': 'Strike Force BR' },
      h('div', { class: 'bg' }),
      h('div', { class: 'intro-stripes' }),
      h('div', { class: 'intro-flash' }),
      h('div', { class: 'intro-logo' },
        h('div', { class: 'intro-title' }, letters('STRIKE', 250), letters('FORCE', 600)),
        h('div', { class: 'intro-br' }, 'BR'),
        h('div', { class: 'intro-line' }),
        h('div', { class: 'intro-sub' }, 'FPS TÁTICO · ONLINE')),
      h('div', { class: 'intro-skip' }, 'clique para continuar'));
    root.append(el);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      removeEventListener('keydown', finish);
      el.classList.add('out');
      setTimeout(() => { el.remove(); resolve(); }, 450);
    };
    const reduced = matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(finish, reduced ? 1200 : LENGTH_MS);
    el.addEventListener('pointerdown', finish);
    addEventListener('keydown', finish);
  });
}
