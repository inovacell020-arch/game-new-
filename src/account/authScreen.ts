// Tela antes do lobby: aba "Entrar" (quem já tem conta) e aba "Criar conta".
// Resolve com a conta quando o jogador entra ou termina o cadastro.

import { h } from '../lobby/dom';
import { NAME_MAX } from '../lobby/profile';
import { EMAIL_MAX, PASSWORD_MAX, PASSWORD_MIN, type Account, type AccountsApi, type Field, type Result } from './accounts';

type Tab = 'entrar' | 'cadastrar';
/** Lembra só se a caixinha estava marcada da última vez (nunca a senha). */
const REMEMBER_PREF = 'sfbr-lembrar-v1';

function readPref(): boolean { try { return localStorage.getItem(REMEMBER_PREF) === '1'; } catch { return false; } }
function writePref(v: boolean): void { try { localStorage.setItem(REMEMBER_PREF, v ? '1' : '0'); } catch { /* opcional */ } }

let uid = 0;
interface FieldEl { wrap: HTMLElement; input: HTMLInputElement; error: HTMLElement }

function field(label: string, name: Field, attrs: Record<string, string | number>): FieldEl {
  const id = `auth-${name}-${++uid}`;
  const input = h('input', { id, name, ...attrs, 'aria-describedby': `${id}-err` });
  const error = h('small', { id: `${id}-err`, class: 'auth-err', 'aria-live': 'polite' });
  const wrap = h('div', { class: 'auth-field' }, h('label', { for: id }, label), input, error);
  return { wrap, input, error };
}

function passwordField(label: string, name: Field, autocomplete: string): FieldEl {
  const f = field(label, name, { type: 'password', autocomplete, maxlength: PASSWORD_MAX, required: '' });
  const eye = h('button', { type: 'button', class: 'auth-eye', 'aria-label': 'Mostrar senha', 'aria-pressed': 'false' }, 'ver');
  eye.addEventListener('click', () => {
    const show = f.input.type === 'password';
    f.input.type = show ? 'text' : 'password';
    eye.textContent = show ? 'ocultar' : 'ver';
    eye.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
    eye.setAttribute('aria-pressed', String(show));
  });
  f.input.after(eye);
  f.input.parentElement!.classList.add('has-eye');
  return f;
}

function rememberBox(): HTMLInputElement {
  const box = h('input', { type: 'checkbox', name: 'lembrar' });
  box.checked = readPref();
  return box;
}

export async function showAuth(root: HTMLElement, store: AccountsApi): Promise<Account> {
  const existing = await store.count().catch(() => 0);
  return new Promise((resolve) => {
    let tab: Tab = existing > 0 ? 'entrar' : 'cadastrar';

    // ----- Entrar
    const lId = field('E-mail ou apelido', 'login', { type: 'text', autocomplete: 'username', maxlength: EMAIL_MAX, required: '' });
    const lPw = passwordField('Senha', 'password', 'current-password');
    const lRemember = rememberBox();
    const lBtn = h('button', { type: 'submit', class: 'btn auth-go' }, 'ENTRAR');
    const loginForm = h('form', { class: 'auth-form', 'aria-label': 'Entrar', novalidate: true },
      lId.wrap, lPw.wrap,
      h('label', { class: 'check' }, lRemember, 'Lembrar login (não pedir senha neste computador)'),
      lBtn,
      h('p', { class: 'muted auth-switch' }, 'Ainda não tem conta? ', h('button', { type: 'button', class: 'link', onclick: () => setTab('cadastrar') }, 'Criar conta')));

    // ----- Criar conta
    const rEmail = field('E-mail', 'email', { type: 'email', autocomplete: 'email', maxlength: EMAIL_MAX, required: '' });
    const rNick = field('Apelido (nick)', 'nick', { type: 'text', autocomplete: 'nickname', maxlength: NAME_MAX, required: '' });
    const rPw = passwordField(`Senha (mínimo ${PASSWORD_MIN})`, 'password', 'new-password');
    const rConfirm = passwordField('Confirmar senha', 'confirm', 'new-password');
    const rRemember = rememberBox();
    const rBtn = h('button', { type: 'submit', class: 'btn auth-go' }, 'CRIAR CONTA');
    const registerForm = h('form', { class: 'auth-form', 'aria-label': 'Criar conta', novalidate: true },
      rEmail.wrap, rNick.wrap, rPw.wrap, rConfirm.wrap,
      h('label', { class: 'check' }, rRemember, 'Lembrar login (não pedir senha neste computador)'),
      rBtn,
      h('p', { class: 'muted auth-switch' }, 'Já tem conta? ', h('button', { type: 'button', class: 'link', onclick: () => setTab('entrar') }, 'Entrar')));

    const tabBtn = (t: Tab, label: string) => h('button', { type: 'button', role: 'tab', id: `auth-tab-${t}`, 'aria-controls': `auth-pane-${t}`, onclick: () => setTab(t) }, label);
    const tabs = { entrar: tabBtn('entrar', 'Entrar'), cadastrar: tabBtn('cadastrar', 'Criar conta') };
    const panes = {
      entrar: h('div', { role: 'tabpanel', id: 'auth-pane-entrar', 'aria-labelledby': 'auth-tab-entrar' }, loginForm),
      cadastrar: h('div', { role: 'tabpanel', id: 'auth-pane-cadastrar', 'aria-labelledby': 'auth-tab-cadastrar' }, registerForm),
    };
    const tablist = h('div', { class: 'tabs auth-tabs', role: 'tablist', 'aria-label': 'Conta' }, tabs.entrar, tabs.cadastrar);
    tablist.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { setTab(tab === 'entrar' ? 'cadastrar' : 'entrar'); tabs[tab].focus(); }
    });

    const screen = h('div', { class: 'auth' },
      h('div', { class: 'bg' }), h('div', { class: 'vignette' }),
      h('section', { class: 'panel auth-card', 'aria-label': 'Conta do jogador' },
        h('div', { class: 'brand auth-brand' }, h('b', {}, 'STRIKE FORCE'), h('span', {}, 'BR')),
        tablist, panes.entrar, panes.cadastrar,
        h('p', { class: 'muted auth-note' }, store.remote
          ? 'Conta salva no servidor do jogo: vale em qualquer PC que entrar nele. A senha nunca é guardada, só uma assinatura dela.'
          : 'Versão de teste: as contas ficam salvas só neste navegador. A senha nunca é guardada, só uma assinatura dela.')));
    root.append(screen);

    function setTab(t: Tab): void {
      tab = t;
      for (const k of ['entrar', 'cadastrar'] as const) {
        const on = k === t;
        tabs[k].setAttribute('aria-selected', String(on));
        tabs[k].className = on ? 'on' : '';
        tabs[k].tabIndex = on ? 0 : -1;
        panes[k].hidden = !on;
      }
      (t === 'entrar' ? lId : rEmail).input.focus();
    }

    const clearErrors = (fs: FieldEl[]) => { for (const f of fs) { f.error.textContent = ''; f.input.removeAttribute('aria-invalid'); } };
    const showError = (map: Partial<Record<Field, FieldEl>>, fallback: FieldEl, r: Extract<Result, { ok: false }>) => {
      const f = map[r.field] ?? fallback;
      f.error.textContent = r.message;
      f.input.setAttribute('aria-invalid', 'true');
      f.input.focus();
    };
    const busy = (btn: HTMLButtonElement, on: boolean, text: string) => { btn.disabled = on; btn.textContent = text; };

    const done = (acc: Account, remember: boolean) => {
      writePref(remember);
      screen.remove();
      resolve(acc);
    };

    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (lBtn.disabled) return;
      clearErrors([lId, lPw]);
      busy(lBtn, true, 'ENTRANDO…');
      try {
        const r = await store.login(lId.input.value, lPw.input.value, lRemember.checked);
        if (r.ok) return done(r.account, lRemember.checked);
        if (r.field === 'login' && lId.input.value.trim()) lPw.input.value = ''; // senha errada: limpa para digitar de novo
        showError({ login: lId, password: lPw }, lId, r);
      } catch {
        showError({}, lId, { ok: false, field: 'login', message: 'Não deu para entrar agora. Tente de novo.' });
      }
      busy(lBtn, false, 'ENTRAR');
    });

    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (rBtn.disabled) return;
      clearErrors([rEmail, rNick, rPw, rConfirm]);
      busy(rBtn, true, 'CRIANDO…');
      try {
        const r = await store.register({ email: rEmail.input.value, nick: rNick.input.value, password: rPw.input.value, confirm: rConfirm.input.value, remember: rRemember.checked });
        if (r.ok) return done(r.account, rRemember.checked);
        showError({ email: rEmail, nick: rNick, password: rPw, confirm: rConfirm }, rEmail, r);
      } catch {
        showError({}, rEmail, { ok: false, field: 'email', message: 'Não deu para salvar a conta (o navegador pode estar bloqueando o armazenamento).' });
      }
      busy(rBtn, false, 'CRIAR CONTA');
    });

    setTab(tab);
  });
}
