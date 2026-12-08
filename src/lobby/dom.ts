// Ajudantes de DOM. Texto sempre entra por textContent (nunca innerHTML),
// então nome de sala ou apelido digitado não vira código na página.

type Attrs = Record<string, string | number | boolean | undefined | ((e: Event) => void)>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

/** SVG gerado pelo próprio código (dados constantes), nunca texto do usuário. */
export function trustedSvg(svg: string, cls = ''): HTMLElement {
  const wrap = h('div', { class: cls });
  wrap.innerHTML = svg;
  return wrap;
}

let toastTimer = 0;
export function toast(text: string, kind: 'info' | 'warn' = 'info'): void {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = text;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el!.className = ''; }, 3200);
}
