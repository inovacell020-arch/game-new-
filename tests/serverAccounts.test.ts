import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountsDb, accountRoutes } from '../server/accounts';
import { jsonStore, sqliteStore } from '../server/store';
import { existsSync, writeFileSync } from 'node:fs';

async function boot(presence: (id: string) => 'offline' | 'lobby' | 'room' | 'match' = () => 'offline') {
  const file = join(mkdtempSync(join(tmpdir(), 'sfbr-')), 'contas.db');
  const db = new AccountsDb(sqliteStore(file), Date.now, 1000);
  const route = accountRoutes(db, presence);
  const server: Server = createServer(async (req, res) => { if (!(await route(req, res))) res.writeHead(404).end(); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() as any };
  };
  const reg = (email: string, nick: string) => call('POST', '/api/auth/register', { email, nick, password: 'segredo1', confirm: 'segredo1', remember: true });
  return { db, file, call, reg, close: () => new Promise((ok) => server.close(ok)) };
}

describe('contas no servidor', () => {
  it('cadastro, me, login por apelido, senha nunca no arquivo, logout invalida o token', async () => {
    const s = await boot();
    const r = await s.reg('biel@x.com', 'Biel');
    expect(r.data).toMatchObject({ ok: true, account: { nick: 'Biel', email: 'biel@x.com' } });
    expect(r.data.account.tag).toMatch(/^[1-9]\d{7}$/);
    const token = r.data.token as string;
    expect((await s.call('GET', '/api/auth/me', undefined, token)).data.account.nick).toBe('Biel');
    const raw = readFileSync(s.file).toString('latin1') + (existsSync(`${s.file}-wal`) ? readFileSync(`${s.file}-wal`).toString('latin1') : '');
    expect(raw).toContain('biel@x.com'); // está mesmo no banco
    expect(raw).not.toContain('segredo1');
    expect(raw).not.toContain(token);
    expect((await s.call('POST', '/api/auth/login', { login: 'biel', password: 'errada1' })).data).toMatchObject({ ok: false, field: 'login' });
    const l = await s.call('POST', '/api/auth/login', { login: 'BIEL', password: 'segredo1', remember: false });
    expect(l.data.ok).toBe(true);
    await s.call('POST', '/api/auth/logout', undefined, token);
    expect((await s.call('GET', '/api/auth/me', undefined, token)).status).toBe(401);
    expect((await s.call('GET', '/api/auth/me', undefined, l.data.token)).status).toBe(200);
    expect((await s.reg('outro@x.com', 'biel')).data).toMatchObject({ ok: false, field: 'nick' });
    expect(s.db.verify(l.data.token)?.nick).toBe('Biel');
    await s.close();
  });

  it('dados sobrevivem a reiniciar o servidor (banco SQLite)', async () => {
    const s = await boot();
    const r = await s.reg('ana@x.com', 'Ana');
    const b = await s.reg('b@x.com', 'Beto');
    await s.call('POST', '/api/friends/request', { id: r.data.account.tag }, b.data.token);
    await s.close();
    s.db.close();
    const again = new AccountsDb(sqliteStore(s.file), Date.now, 1000);
    expect(again.verify(r.data.token)?.nick).toBe('Ana');
    expect(again.count).toBe(2);
    expect(again.byTag(r.data.account.tag)?.email).toBe('ana@x.com');
    const pend = await again.friendsOf(again.verify(r.data.token)!, () => 'offline').pending();
    expect(pend.incoming.map((p) => p.nick)).toEqual(['Beto']);
    expect((await again.login('ana', 'segredo1', false)).ok).toBe(true);
    again.close();
  });

  it('contas do contas.json antigo passam para o banco na primeira vez', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfbr-'));
    const old = new AccountsDb(jsonStore(join(dir, 'contas.json')), Date.now, 1000);
    const r = await old.register({ email: 'velho@x.com', nick: 'Velho', password: 'segredo1', confirm: 'segredo1', remember: true });
    // formato da 1ª versão: amigos como texto
    const legacy = JSON.parse(readFileSync(join(dir, 'contas.json'), 'utf8'));
    writeFileSync(join(dir, 'contas.json'), JSON.stringify({ v: 1, accounts: legacy.accounts, friends: '{"v":1,"links":[]}' }));
    const db = new AccountsDb(sqliteStore(join(dir, 'contas.db')), Date.now, 1000);
    expect(db.count).toBe(1);
    expect(db.verify(r.token)?.nick).toBe('Velho');
    expect(existsSync(join(dir, 'contas.json'))).toBe(false);
    expect(existsSync(join(dir, 'contas.json.migrado-para-banco'))).toBe(true);
    db.close();
  });

  it('amigos entre duas contas, com presença e nível', async () => {
    const s = await boot((id) => (s2.db.verify(ana)?.id === id ? 'match' : 'offline'));
    const s2 = s;
    const biel = (await s.reg('b@x.com', 'Biel')).data;
    const anaR = (await s.reg('a@x.com', 'Ana')).data;
    const ana = anaR.token as string;
    await s.call('POST', '/api/auth/level', { level: 12 }, ana);
    const found = await s.call('GET', '/api/friends/search?q=an', undefined, biel.token);
    // busca por apelido, ainda não é amiga: não mostra se está online
    expect(found.data.results).toEqual([{ id: anaR.account.tag, nick: 'Ana', level: 12, online: false }]);
    // busca pelo ID exato (que a Ana passou): mostra que ela está online e onde
    const byId = await s.call('GET', `/api/friends/search?q=%23${anaR.account.tag}`, undefined, biel.token);
    expect(byId.data.results).toEqual([{ id: anaR.account.tag, nick: 'Ana', level: 12, online: true }]); // onde ela está: só para amigos
    expect((await s.call('POST', '/api/friends/request', { id: `#${anaR.account.tag}` }, biel.token)).data).toEqual({ ok: true });
    expect((await s.call('GET', '/api/friends/pending', undefined, ana)).data.incoming[0].nick).toBe('Biel');
    await s.call('POST', '/api/friends/accept', { id: biel.account.tag }, ana);
    expect((await s.call('GET', '/api/friends', undefined, biel.token)).data.friends).toEqual([{ id: anaR.account.tag, nick: 'Ana', level: 12, online: true, where: 'match' }]);
    expect((await s.call('GET', '/api/friends', undefined)).status).toBe(401);
    await s.close();
  });

  it('pedido grande demais ou JSON estragado é recusado; muitas tentativas de login travam', async () => {
    const s = await boot();
    expect((await s.call('POST', '/api/auth/login', 'x'.repeat(9000))).status).toBe(400);
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await s.call('POST', '/api/auth/login', { login: 'x', password: 'y' })).status;
    expect(last).toBe(429);
    await s.close();
  });

  it('migração ignora conta repetida; erro do banco vira 500 sem derrubar o servidor', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfbr-'));
    const old = new AccountsDb(jsonStore(join(dir, 'contas.json')), Date.now, 1000);
    await old.register({ email: 'a@x.com', nick: 'Alfa', password: 'segredo1', confirm: 'segredo1', remember: true });
    const legacy = JSON.parse(readFileSync(join(dir, 'contas.json'), 'utf8'));
    legacy.accounts.push({ ...legacy.accounts[0], id: 'outro', email: 'b@x.com', nick: 'ALFA' }); // mesmo ID público e apelido
    writeFileSync(join(dir, 'contas.json'), JSON.stringify(legacy));
    const db = new AccountsDb(sqliteStore(join(dir, 'contas.db')), Date.now, 1000);
    expect(db.count).toBe(1);
    db.close(); // banco fechado: qualquer gravação falha
    const route = accountRoutes(db, () => 'offline');
    const server = createServer(async (req, res) => { if (!(await route(req, res))) res.writeHead(404).end(); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as { port: number }).port;
    const r = await fetch(`http://127.0.0.1:${port}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', nick: 'Novo', password: 'segredo1', confirm: 'segredo1' }) });
    expect(r.status).toBe(500);
    expect(db.count).toBe(1); // a conta que não foi gravada não fica só na memória
    await new Promise((ok) => server.close(ok));
  });
});
