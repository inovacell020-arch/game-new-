/// <reference types="vite/client" />
import './lobby.css';
import { Lobby } from './app';

const lobby = new Lobby(document.getElementById('lobby')!);
// aberto pelo servidor do modo online: salas de verdade (sem servidor, segue com as de exemplo)
void lobby.goOnline();
// recarga do Vite em desenvolvimento: libera WebGL e timers da versão antiga
import.meta.hot?.dispose(() => lobby.dispose());
