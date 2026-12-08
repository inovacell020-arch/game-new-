/// <reference types="vite/client" />
import './lobby.css';
import { Lobby, type LobbySession } from './app';
import { h } from './dom';
import { accountsApi, RemoteAccounts } from '../account/remote';
import { loadProgress, rankInfo } from '../progression';
import { showAuth } from '../account/authScreen';
import { playIntro } from '../account/intro';
import { activateAccount, deactivateAccount, OWNER_KEY } from '../account/profileData';

const root = document.getElementById('lobby')!;
let lobby: Lobby | null = null;

function storage(): Storage | null { try { return localStorage; } catch { return null; } }

/** Aviso no lugar do lobby (sem lobby por trás para não gravar nada). */
function notice(title: string, text: string, button?: { label: string; onclick: () => void }): void {
  lobby?.dispose();
  lobby = null;
  root.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'bg' }),
    h('section', { class: 'panel auth-card', role: 'alertdialog', 'aria-label': title },
      h('div', { class: 'brand auth-brand' }, h('b', {}, 'STRIKE FORCE'), h('span', {}, 'BR')),
      h('h2', {}, title), h('p', { class: 'muted' }, text),
      button ? h('button', { class: 'btn auth-go', onclick: button.onclick }, button.label) : null)));
}

async function start(): Promise<void> {
  // sorteio seguro (sal e token) existe até em http; o hash tem versão em JS quando falta crypto.subtle
  if (!globalThis.crypto?.getRandomValues) {
    notice('Navegador sem suporte', 'Este navegador é antigo demais para entrar na conta. Use o Google Chrome atualizado.');
    return;
  }
  const store = await accountsApi();
  // abertura com o nome do jogo (enquanto isso já confere se o login está lembrado)
  const remembered = store.current().catch(() => null);
  await playIntro(root);
  // "lembrar login": com sessão válida entra direto, sem pedir senha
  const account = (await remembered) ?? (await showAuth(root, store));
  const kv = storage();
  if (kv) activateAccount(kv, account);
  // contas no servidor: os amigos veem o nível da patente (o progresso ainda fica neste navegador)
  if (store instanceof RemoteAccounts) void store.reportLevel(rankInfo(loadProgress().xp).level);
  const session: LobbySession = {
    account,
    rename: async (nick) => {
      const r = await store.rename(account.id, nick);
      if (r.ok) session.account = r.account;
      return r;
    },
    logout: async () => {
      await store.logout();
      const s = storage();
      if (s) deactivateAccount(s);
      lobby?.dispose();
      location.reload();
    },
  };
  // outra aba entrou com outra conta (ou saiu): os dados do jogo agora são dela, então esta aba para
  addEventListener('storage', (e) => {
    if (e.key !== OWNER_KEY && e.key !== null) return;
    if (!lobby || storage()?.getItem(OWNER_KEY) === account.id) return;
    notice('Conta trocada em outra aba', `Outra aba do jogo entrou com outra conta ou saiu de ${account.nick}. Para não misturar o progresso, esta aba parou.`,
      { label: 'USAR ESTA ABA', onclick: () => location.reload() });
  });
  lobby = new Lobby(root, session);
  // aberto pelo servidor do modo online: salas de verdade (sem servidor, segue com as de exemplo)
  void lobby.goOnline();
}

start().catch(() => notice('Não deu para abrir', 'O navegador bloqueou o armazenamento do jogo. Tente sair do modo anônimo ou liberar cookies e dados de sites.',
  { label: 'TENTAR DE NOVO', onclick: () => location.reload() }));
// recarga do Vite em desenvolvimento: libera WebGL e timers da versão antiga
import.meta.hot?.dispose(() => lobby?.dispose());
