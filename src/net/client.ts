// Conexão do navegador com o servidor do modo online.
// Só funciona quando a página veio do próprio servidor (npm run online):
// no link de teste estático não há servidor e o lobby segue com salas de exemplo.

import { serverToken } from '../account/token';
import { PROTOCOL, WS_PATH, type ClientMsg, type ServerMsg } from './protocol';

const TOKEN_KEY = 'sfbr-net-sessao';

function readToken(): string | undefined { try { return sessionStorage.getItem(TOKEN_KEY) ?? undefined; } catch { return undefined; } }
function writeToken(t: string) { try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* sem armazenamento: perde a vaga ao trocar de página */ } }

/**
 * O servidor do jogo está do outro lado? Desiste depois de 6 s esperando de verdade.
 * O tempo em que a página ficou travada (montando o mapa, compilando sombras) não conta:
 * num PC mais lento isso passa de 6 s, e o jogo achava que não havia servidor, caía no
 * login local sem a conta e devolvia o jogador ao lobby ao entrar na partida.
 */
export async function serverAvailable(): Promise<boolean> {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return false;
  const ctl = new AbortController();
  const stopWait = awakeTimeout(6000, () => ctl.abort());
  try {
    const r = await fetch('/api/info', { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) return false;
    const info = await r.json() as { game?: string; protocol?: number };
    return info.game === 'strike-force-br' && info.protocol === PROTOCOL;
  } catch { return false; } finally { stopWait(); }
}

/** chama done() depois de ms de espera em que a página estava livre (pulos maiores que 1 s não contam) */
export function awakeTimeout(ms: number, done: () => void, step = 250, clock = () => performance.now()): () => void {
  let waited = 0, last = clock();
  const timer = setInterval(() => {
    const now = clock(), gap = now - last;
    last = now;
    waited += gap > 1000 ? step : gap;
    if (waited >= ms) { clearInterval(timer); done(); }
  }, step);
  return () => clearInterval(timer);
}

type Handler = (m: ServerMsg) => void;

export class NetClient {
  id = '';
  /** diferença entre o relógio do servidor e o daqui (ms) */
  private offset = 0;
  private offsetReady = false;
  rtt = 0;
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private pingTimer = 0;
  private closedByUs = false;
  onClose: (reason: string) => void = () => {};

  constructor(private hello: { name: string; level: number; account?: string }) {}

  /** conecta e espera o "bem-vindo" do servidor */
  connect(): Promise<void> {
    return new Promise((ok, fail) => {
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      let welcomed = false;
      // account: token da conta no servidor (thread de contas), para o servidor saber quem é
      ws.onopen = () => this.send({ t: 'hello', v: PROTOCOL, token: readToken(), account: serverToken(), ...this.hello });
      ws.onmessage = (e) => {
        let m: ServerMsg;
        try { m = JSON.parse(String(e.data)); } catch { return; }
        if (m.t === 'welcome') {
          welcomed = true;
          this.id = m.id; writeToken(m.token);
          this.offset = m.serverTime - performance.now();
          this.ping();
          this.pingTimer = window.setInterval(() => this.ping(), 2000);
          ok();
        } else if (m.t === 'pong') this.onPong(m.c, m.s);
        else if (m.t === 'error' && !welcomed) { fail(new Error(m.msg)); return; }
        for (const h of this.handlers) h(m);
      };
      ws.onclose = (e) => {
        clearInterval(this.pingTimer);
        if (!welcomed) { fail(new Error('Não consegui falar com o servidor.')); return; }
        if (!this.closedByUs) this.onClose(e.reason || 'A conexão com o servidor caiu.');
      };
    });
  }

  on(h: Handler): () => void { this.handlers.add(h); return () => this.handlers.delete(h); }

  send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  close() { this.closedByUs = true; clearInterval(this.pingTimer); this.ws?.close(); }

  /** agora, no relógio do servidor (ms) */
  serverNow() { return performance.now() + this.offset; }

  private ping() { this.send({ t: 'ping', c: performance.now() }); }

  private onPong(c: number, s: number) {
    const now = performance.now(), rtt = now - c;
    this.rtt = this.rtt ? this.rtt * 0.8 + rtt * 0.2 : rtt;
    const off = s + rtt / 2 - now;
    // suaviza: um ping atrasado não pode fazer os outros jogadores pularem
    this.offset = this.offsetReady ? this.offset * 0.85 + off * 0.15 : off;
    this.offsetReady = true;
  }
}
