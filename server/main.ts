// Servidor do Strike Force BR para jogar com amigos.
// Um programa só: entrega as páginas do jogo (pasta dist/) e conversa com os
// navegadores pelo WebSocket em /ws, na mesma porta (padrão 8080).
//
//   npm run online          (monta o jogo e liga o servidor)
//   PORTA=9000 npm run servidor
//
// Só entrega arquivos de dentro de dist/ e só aceita mensagens no formato do
// jogo (src/net/protocol.ts): é seguro deixar um amigo entrar por um link.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { execFile } from 'node:child_process';
import { startTunnel } from './tunnel';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseClientMsg, PROTOCOL, SNAP_RATE, WS_PATH, type ServerMsg } from '../src/net/protocol';
import { GameServer } from './gameServer';
import { loadMap } from './maps';
import { AccountsDb, accountRoutes } from './accounts';

const PORT = Number(process.env.PORTA ?? process.env.PORT ?? 8080);
const ROOT = resolve(process.env.SFBR_DIST ?? 'dist');
const MAX_MSGS_PER_SEC = 90;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm',
};

if (!existsSync(join(ROOT, 'lobby.html'))) {
  console.error(`\n  Não achei o jogo montado em ${ROOT}. Rode "npm run build" antes (o iniciar-servidor.bat já faz isso).\n`);
  process.exit(1);
}

const game = new GameServer();
// SFBR_MINUTOS=1 deixa as partidas com 1 minuto (bom para testar o fim)
if (Number(process.env.SFBR_MINUTOS) > 0) game.matchMinutes = Math.min(60, Number(process.env.SFBR_MINUTOS));

/** rotas extras /api/* (a thread de contas pluga cadastro/login/amigos aqui) */
export type ApiRoute = (req: IncomingMessage, res: ServerResponse) => boolean | Promise<boolean>;
export const apiRoutes: ApiRoute[] = [];

// Contas e amigos (server-data/contas.json; SFBR_DADOS muda a pasta). O WebSocket usa a mesma conta.
const accountsDb = new AccountsDb(resolve(process.env.SFBR_DADOS ?? 'server-data', 'contas.json'));
game.accountCheck = (token) => { const r = accountsDb.verify(token); return r ? { id: r.id, nick: r.nick } : null; };
apiRoutes.push(accountRoutes(accountsDb, (id) => game.presenceOf(id)));

function api(res: ServerResponse, path: string): boolean {
  if (path === '/api/info') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ game: 'strike-force-br', protocol: PROTOCOL, online: game.playersOnline }));
    return true;
  }
  return false;
}

const server = createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.url?.startsWith('/api/')) { res.writeHead(405).end(); return; }
  let path: string;
  try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (path.startsWith('/api/')) {
    if (api(res, path)) return;
    for (const r of apiRoutes) if (await r(req, res)) return;
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"erro":"não encontrado"}');
    return;
  }
  if (path === '/') path = '/lobby.html';
  // nunca sai de dist/ (../ e afins)
  const file = resolve(ROOT, '.' + normalize(path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
  let st;
  try { st = statSync(file); } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Não encontrado'); return; }
  if (!st.isFile()) { res.writeHead(404).end(); return; }
  const ext = extname(file).toLowerCase();
  res.writeHead(200, {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'content-length': st.size,
    // arquivos com hash no nome podem ficar no cache; as páginas não
    'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  // arquivo sumiu no meio (ex.: jogo sendo montado de novo): encerra só este pedido
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
});

const wss = new WebSocketServer({ server, path: WS_PATH, maxPayload: 16 * 1024 });

wss.on('connection', (ws: WebSocket) => {
  let id: string | null = null;
  let budget = MAX_MSGS_PER_SEC, budgetAt = Date.now();
  const send = (m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  // sem dizer "olá" em 10 s: desliga
  const helloTimer = setTimeout(() => { if (!id) ws.close(4000, 'sem hello'); }, 10_000);
  ws.on('message', (data, isBinary) => {
    // limite de mensagens por segundo (quem passa muito do limite cai)
    const now = Date.now();
    budget = Math.min(MAX_MSGS_PER_SEC, budget + ((now - budgetAt) / 1000) * MAX_MSGS_PER_SEC);
    budgetAt = now;
    if ((budget -= 1) < -MAX_MSGS_PER_SEC) { ws.close(4008, 'mensagens demais'); return; }
    if (budget < 0 || isBinary) return;
    const m = parseClientMsg(data.toString());
    if (!m) return;
    if (!id) {
      if (m.t !== 'hello') return;
      id = game.hello(m, send);
      if (!id) ws.close(4001, 'recusado'); else clearTimeout(helloTimer);
      return;
    }
    try { game.handle(id, m); } catch (e) { console.error('Erro tratando mensagem:', e); }
  });
  ws.on('close', () => { clearTimeout(helloTimer); if (id) game.bye(id, send); });
  ws.on('error', () => ws.terminate());
});

// mantém conexões vivas (alguns túneis derrubam conexão parada)
setInterval(() => { for (const c of wss.clients) if (c.readyState === c.OPEN) c.ping(); }, 20_000).unref();
setInterval(() => { try { game.tick(); } catch (e) { console.error('Erro no tick:', e); } }, 1000 / SNAP_RATE);

// monta o mapa antes do primeiro jogador (leva alguns segundos)
console.log('Preparando o mapa Porto...');
loadMap('porto');

server.listen(PORT, () => {
  // placas virtuais (WSL, Hyper-V, VirtualBox, VMware, Docker) não servem para o amigo: ficam de fora
  const virtual = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|vbox|loopback/i;
  const lan = Object.entries(networkInterfaces())
    .filter(([name]) => !virtual.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((n) => n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
  console.log('\n  ================= STRIKE FORCE BR · SERVIDOR LIGADO =================');
  console.log(`  Neste PC:              http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  Amigo na mesma rede:   http://${ip}:${PORT}`);
  console.log('  Para fechar o servidor: feche esta janela (ou Ctrl+C).');
  console.log('  ======================================================================\n');
  // iniciar-servidor.bat pede para abrir o navegador só agora, com o servidor pronto
  if (process.env.SFBR_ABRIR === '1' && process.platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], () => { /* sem navegador: segue */ });
  }
  // jogar-pela-internet.bat: cria o link para o amigo de outra casa
  if (process.env.SFBR_TUNEL) {
    startTunnel(process.env.SFBR_TUNEL, PORT, (url) => {
      console.log('\n  ##################### LINK PARA O SEU AMIGO #####################');
      console.log(`  ${url}`);
      console.log('  Mande esse link para ele abrir no navegador (funciona em qualquer internet).');
      console.log('  O link muda toda vez que você abre o servidor e para quando fecha esta janela.');
      console.log('  ##################################################################\n');
    });
  }
});
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') console.error(`\n  A porta ${PORT} já está em uso. O servidor já está aberto em outra janela?\n`);
  else console.error(e);
  process.exit(1);
});

export { game };
