// Link pela internet (amigo em outra casa): túnel rápido da Cloudflare, sem conta.
// O jogo não abre nenhuma porta no roteador: o programa cloudflared liga daqui para
// a Cloudflare e ela entrega um endereço https://<nome>.trycloudflare.com que chega
// neste servidor. O link muda a cada vez e some quando a janela fecha.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';

const LINK = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** acha o link no texto que o cloudflared escreve (exportado para teste) */
export function findTunnelLink(text: string): string | null { return LINK.exec(text)?.[0] ?? null; }

export function startTunnel(exe: string, port: number, onLink: (url: string) => void): ChildProcess | null {
  if (!existsSync(exe)) {
    console.error(`\n  Não achei o programa do túnel em ${exe}. Rode o jogar-pela-internet.bat de novo.\n`);
    return null;
  }
  console.log('  Criando o link pela internet (uns 10 segundos)...');
  const child = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let found = false, buf = '';
  const read = (d: Buffer) => {
    if (found) return;
    buf = (buf + d.toString()).slice(-4000);
    const url = findTunnelLink(buf);
    if (url) { found = true; onLink(url); }
  };
  child.stdout?.on('data', read);
  child.stderr?.on('data', read);
  child.on('exit', (code) => { if (!found) console.error(`\n  O túnel não conseguiu criar o link (código ${code}). Confira a internet e abra de novo.\n`); else console.error('\n  O link pela internet caiu. Feche e abra o jogar-pela-internet.bat de novo.\n'); });
  // fechou o servidor: fecha o túnel junto
  const stop = () => { if (!child.killed) child.kill(); };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { stop(); process.exit(0); });
  return child;
}
