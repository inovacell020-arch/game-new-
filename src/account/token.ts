// Token de sessão das contas no servidor do jogo (sem outras dependências: o cliente
// do modo online, src/net/client.ts, manda ele no "olá" do WebSocket).

export const SERVER_SESSION_KEY = 'sfbr-sessao-servidor-v1';

/** Token guardado neste navegador (esta aba primeiro, depois o "lembrado"). */
export function serverToken(): string | undefined {
  for (const kind of ['sessionStorage', 'localStorage'] as const) {
    try {
      const t = globalThis[kind].getItem(SERVER_SESSION_KEY);
      if (t && /^[0-9a-f]{64}$/.test(t)) return t;
    } catch { /* sem armazenamento */ }
  }
  return undefined;
}
