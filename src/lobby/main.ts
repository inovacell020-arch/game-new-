/// <reference types="vite/client" />
import './lobby.css';
import { Lobby, type LobbySession } from './app';
import { accounts } from '../account/accounts';
import { showAuth } from '../account/authScreen';
import { activateAccount, deactivateAccount } from '../account/profileData';

const root = document.getElementById('lobby')!;
let lobby: Lobby | null = null;

function storage(): Storage | null { try { return localStorage; } catch { return null; } }

async function start(): Promise<void> {
  const store = accounts();
  // "lembrar login": com sessão válida entra direto, sem pedir senha
  const account = (await store.current()) ?? (await showAuth(root, store));
  const kv = storage();
  if (kv) activateAccount(kv, account);
  const session: LobbySession = {
    account,
    rename: (nick) => store.rename(account.id, nick),
    logout: async () => {
      await store.logout();
      const s = storage();
      if (s) deactivateAccount(s);
      lobby?.dispose();
      location.reload();
    },
  };
  lobby = new Lobby(root, session);
}

void start();
// recarga do Vite em desenvolvimento: libera WebGL e timers da versão antiga
import.meta.hot?.dispose(() => lobby?.dispose());
