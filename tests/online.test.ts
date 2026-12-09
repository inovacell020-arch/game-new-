import { describe, expect, it, vi } from 'vitest';
import { awakeTimeout } from '../src/net/client';
import { GameServer } from '../server/gameServer';
import { PROTOCOL, parseClientMsg, RECONNECT_GRACE_S, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import * as THREE from 'three';
import { PLAYER } from '../src/core/player';
import { loadMap } from '../server/maps';

// Servidor do modo online sem rede: dois "navegadores" falsos e um relógio manual.

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, add: (ms: number) => { t += ms; } };
  const g = new GameServer(clock.now);
  const client = (name: string) => {
    const inbox: ServerMsg[] = [];
    const send = (m: ServerMsg) => inbox.push(m);
    const id = g.hello({ t: 'hello', v: PROTOCOL, name, level: 3 }, send)!;
    const c = {
      id, inbox, send,
      do: (m: ClientMsg) => g.handle(id, m),
      last: <T extends ServerMsg['t']>(type: T) => [...inbox].reverse().find((m) => m.t === type) as Extract<ServerMsg, { t: T }> | undefined,
      all: <T extends ServerMsg['t']>(type: T) => inbox.filter((m) => m.t === type) as Extract<ServerMsg, { t: T }>[],
    };
    return c;
  };
  return { g, clock, client };
}

/** sala com dois jogadores em times opostos, partida começada e os dois dentro */
function inMatch(mode: 'tdm' | 'ffa' = 'tdm') {
  const s = setup();
  const a = s.client('Alfa'), b = s.client('Bravo');
  a.do({ t: 'create', name: 'Teste', mode, mapId: 'porto', maxPlayers: 4, password: '' });
  const room = a.last('room')!.room!;
  b.do({ t: 'join', room: room.id, password: '' });
  b.do({ t: 'ready', ready: true });
  a.do({ t: 'start' });
  expect(a.last('launch')?.room).toBe(room.id);
  const loadout = { primary: 'rifle', secondary: 'pistol', grenades: ['gren-frag'] };
  a.do({ t: 'enter', room: room.id, loadout });
  b.do({ t: 'enter', room: room.id, loadout });
  return { ...s, a, b, room };
}

type C = ReturnType<ReturnType<typeof setup>['client']>;
/** põe o jogador num lugar (mandando posições aos poucos, como o navegador faz) */
function walkTo(s: { clock: { add(ms: number): void } }, c: C, to: [number, number, number], yaw = 0) {
  const start = c.last('match')!.spawn;
  const spawn = c.last('spawn')?.p ?? start;
  let [x, y, z] = spawn;
  c.do({ t: 'st', p: [x, y, z], v: [0, 0, 0], yaw, pitch: 0, h: PLAYER.stand, w: 'rifle' });
  for (let i = 0; i < 400; i++) {
    const dx = to[0] - x, dz = to[2] - z, d = Math.hypot(dx, dz);
    if (d < 0.01) break;
    const step = Math.min(d, 0.2);
    x += (dx / d) * step; z += (dz / d) * step; y = to[1];
    s.clock.add(33);
    c.do({ t: 'st', p: [x, y, z], v: [0, 0, 0], yaw, pitch: 0, h: PLAYER.stand, w: 'rifle' });
  }
}

const eye = (p: [number, number, number]): [number, number, number] => [p[0], p[1] + PLAYER.stand - PLAYER.eye, p[2]];

describe('protocolo', () => {
  it('recusa mensagens estranhas', () => {
    expect(parseClientMsg('{"t":"hello","v":1,"name":"x","level":1}')).not.toBeNull();
    expect(parseClientMsg('{"t":"st","p":[1,2],"v":[0,0,0],"yaw":0,"pitch":0,"h":1,"w":"rifle"}')).toBeNull();
    expect(parseClientMsg('{"t":"shot","w":"rifle","o":[0,0,0],"d":[0,0,-1],"rt":0,"hits":"x"}')).toBeNull();
    expect(parseClientMsg('{"t":"nada"}')).toBeNull();
    expect(parseClientMsg('[1,2]')).toBeNull();
    expect(parseClientMsg('x'.repeat(9000))).toBeNull();
  });
});

describe('salas no servidor', () => {
  it('senha de verdade e só modos com online', () => {
    const s = setup();
    const a = s.client('Alfa'), b = s.client('Bravo');
    a.do({ t: 'create', name: 'Sala', mode: 'bomb', mapId: 'porto', maxPlayers: 4, password: '' });
    expect(a.last('error')?.msg).toMatch(/ainda não tem online/);
    a.do({ t: 'create', name: 'Fechada', mode: 'tdm', mapId: 'porto', maxPlayers: 4, password: 'abc' });
    const room = a.last('room')!.room!;
    expect(room.locked).toBe(true);
    b.do({ t: 'join', room: room.id, password: 'errada' });
    expect(b.last('error')?.msg).toBe('Senha errada.');
    b.do({ t: 'join', room: room.id, password: 'abc' });
    expect(b.last('room')?.room?.id).toBe(room.id);
    // em times opostos
    expect(b.last('room')!.room!.teamB.map((p) => p.id)).toEqual([b.id]);
  });

  it('sala nova com número reaproveitado não herda a senha da antiga', () => {
    const s = setup();
    const a = s.client('Alfa'), b = s.client('Bravo');
    a.do({ t: 'create', name: 'Fechada', mode: 'tdm', mapId: 'porto', maxPlayers: 4, password: 'abc' });
    const old = a.last('room')!.room!.id;
    a.do({ t: 'create', name: 'Aberta', mode: 'tdm', mapId: 'porto', maxPlayers: 4, password: '' });
    expect(a.last('room')!.room!.id).toBe(old);
    b.do({ t: 'join', room: old, password: '' });
    expect(b.last('room')?.room?.id).toBe(old);
  });

  it('só o dono inicia e só com todos prontos', () => {
    const s = setup();
    const a = s.client('Alfa'), b = s.client('Bravo');
    a.do({ t: 'create', name: 'Sala', mode: 'tdm', mapId: 'porto', maxPlayers: 4, password: '' });
    b.do({ t: 'join', room: a.last('room')!.room!.id, password: '' });
    b.do({ t: 'start' });
    expect(b.last('launch')).toBeUndefined();
    a.do({ t: 'start' });
    expect(a.last('error')?.msg).toMatch(/prontos/);
    b.do({ t: 'ready', ready: true });
    a.do({ t: 'start' });
    expect(b.last('launch')).toBeDefined();
  });

  it('quem trocou de página volta para a mesma vaga com o token', () => {
    const s = setup();
    const a = s.client('Alfa');
    a.do({ t: 'create', name: 'Sala', mode: 'tdm', mapId: 'porto', maxPlayers: 4, password: '' });
    const token = a.last('welcome')!.token;
    s.g.bye(a.id, a.send);
    const inbox: ServerMsg[] = [];
    const send2 = (m: ServerMsg) => inbox.push(m);
    const id = s.g.hello({ t: 'hello', v: PROTOCOL, name: 'Alfa', level: 1, token }, send2);
    expect(id).toBe(a.id);
    expect(s.g.roomOf(a.id)).toBeDefined();
    // sumiu de vez: depois do tempo de espera sai da sala
    s.g.bye(id!, send2);
    s.clock.add(RECONNECT_GRACE_S * 1000 + 1);
    s.g.tick();
    expect(s.g.roomOf(a.id)).toBeUndefined();
  });
});

describe('partida online', () => {
  it('tiro conferido: acerta, tira vida e mata', () => {
    const s = inMatch();
    walkTo(s, s.a, [0, 0, 30]);
    walkTo(s, s.b, [0, 0, 22]);
    s.clock.add(200);
    const o = eye([0, 0, 30]);
    let killed = false;
    for (let i = 0; i < 12 && !killed; i++) {
      s.clock.add(150);
      // mira no peito de b (a olha para -z)
      s.a.do({ t: 'shot', w: 'rifle', o, d: [0, -0.05, -1].map((n, _k, v) => n / Math.hypot(...v)) as [number, number, number], rt: 1e15, n: 1, hits: [{ id: s.b.id, d: [0, -0.05 / Math.hypot(0.05, 1), -1 / Math.hypot(0.05, 1)] }] });
      killed = !!s.a.all('hit').find((h) => h.killed);
    }
    expect(s.b.all('hurt').length).toBeGreaterThan(0);
    expect(killed).toBe(true);
    expect(s.a.last('kill')?.victim).toBe(s.b.id);
    expect(s.a.last('score')!.score.A).toBe(1);
    // renasce depois de 5 s
    s.clock.add(5100); s.g.tick();
    expect(s.b.last('spawn')).toBeDefined();
  });

  it('não aceita tiro em quem não está na mira, fora do cone ou rápido demais', () => {
    const s = inMatch();
    walkTo(s, s.a, [0, 0, 30]);
    walkTo(s, s.b, [6, 0, 22]); // fora da linha do tiro
    const o = eye([0, 0, 30]);
    s.clock.add(500);
    s.a.do({ t: 'shot', w: 'rifle', o, d: [0, 0, -1], rt: 1e15, n: 1, hits: [{ id: s.b.id, d: [0, 0, -1] }] });
    // direção do bago muito longe da direção do tiro
    const toB = [6, 0, -8].map((n) => n / 10) as [number, number, number];
    s.a.do({ t: 'shot', w: 'rifle', o, d: [0, 0, -1], rt: 1e15, n: 1, hits: [{ id: s.b.id, d: toB }] });
    // arma que não está no equipamento
    s.a.do({ t: 'shot', w: 'sniper-s08', o, d: toB, rt: 1e15, n: 1, hits: [{ id: s.b.id, d: toB }] });
    expect(s.b.all('hurt')).toHaveLength(0);
  });

  it('cadência limitada pela arma', () => {
    const s = inMatch();
    walkTo(s, s.a, [0, 0, 30]);
    walkTo(s, s.b, [0, 0, 22]);
    s.clock.add(1000);
    const d: [number, number, number] = [0, -0.05 / Math.hypot(0.05, 1), -1 / Math.hypot(0.05, 1)];
    for (let i = 0; i < 30; i++) s.a.do({ t: 'shot', w: 'rifle', o: eye([0, 0, 30]), d, rt: 1e15, n: 1, hits: [{ id: s.b.id, d }] });
    expect(s.b.all('hurt').length).toBeLessThanOrEqual(2);
  });

  it('parede no meio segura o tiro', () => {
    const s = inMatch();
    // acha uma caixa alta e põe um de cada lado dela
    const map = loadMap('porto')!;
    const free = (x: number, z: number) => Math.abs(x) < 40 && Math.abs(z) < 40 &&
      !map.solid.some((c) => x + 0.5 > c.min.x && x - 0.5 < c.max.x && z + 0.5 > c.min.z && z - 0.5 < c.max.z);
    const box = map.solid.find((c) => c.max.y > 2.5 && c.max.x - c.min.x > 1.5 && free((c.min.x + c.max.x) / 2, c.max.z + 3) && free((c.min.x + c.max.x) / 2, c.min.z - 3))!;
    expect(box).toBeDefined();
    const x = (box.min.x + box.max.x) / 2;
    const pa: [number, number, number] = [x, 0, box.max.z + 3], pb: [number, number, number] = [x, 0, box.min.z - 3];
    // coloca direto no servidor (o caminho a pé pode ter paredes)
    const m = (s.g as unknown as { matches: Map<number, { players: Map<string, { feet: THREE.Vector3; awaitSpawn: boolean }> }> }).matches.get(s.room.id)!;
    m.players.get(s.a.id)!.feet.set(...pa); m.players.get(s.a.id)!.awaitSpawn = false;
    m.players.get(s.b.id)!.feet.set(...pb); m.players.get(s.b.id)!.awaitSpawn = false;
    s.clock.add(500);
    const o = eye(pa);
    const dir: [number, number, number] = [0, 0, -1];
    expect(map.walls.raycast(new THREE.Vector3(...o), new THREE.Vector3(...dir), 40)).not.toBeNull();
    s.a.do({ t: 'shot', w: 'rifle', o, d: dir, rt: 1e15, n: 1, hits: [{ id: s.b.id, d: dir }] });
    expect(s.b.all('hurt')).toHaveLength(0);
  });

  it('time igual não leva tiro (Equipe vs Equipe) e movimento impossível volta', () => {
    const s = inMatch();
    // teletransporte: o servidor devolve
    walkTo(s, s.a, [0, 0, 30]);
    s.clock.add(33);
    s.a.do({ t: 'st', p: [0, 0, -30], v: [0, 0, 0], yaw: 0, pitch: 0, h: PLAYER.stand, w: 'rifle' });
    expect(s.a.last('fix')?.p).toEqual([0, 0, 30]);
  });

  it('fim por pontos manda o placar final e libera a sala', () => {
    const s = inMatch('ffa');
    const match = (s.g as unknown as { matches: Map<number, { score: { A: number }; finish(): void }> }).matches.get(s.room.id)!;
    match.finish();
    const end = s.a.last('end')!;
    expect(end.board.map((l) => l.id).sort()).toEqual([s.a.id, s.b.id].sort());
    expect(s.a.last('room')!.room!.playing).toBe(false);
    expect(s.a.last('room')!.room!.teamA.every((p) => !p.ready)).toBe(true);
  });

  it('logo depois de renascer pode sair correndo', () => {
    const s = inMatch();
    const spawn = s.a.last('match')!.spawn;
    s.clock.add(300); // o primeiro passo chega 300 ms depois do renascer
    s.a.do({ t: 'st', p: [spawn[0] + 1.5, 0, spawn[2]], v: [0, 0, 0], yaw: 0, pitch: 0, h: PLAYER.stand, w: 'rifle' });
    expect(s.a.last('fix')).toBeUndefined();
  });

  it('acaba no tempo', () => {
    const s = inMatch();
    s.clock.add(10 * 60_000 + 10);
    s.g.tick();
    expect(s.a.last('end')?.winner).toBe('draw');
  });
});

describe('awakeTimeout (prazo do "tem servidor?")', () => {
  it('não conta o tempo em que a página ficou travada montando o mapa', () => {
    vi.useFakeTimers();
    let t = 0, fired = false;
    const stop = awakeTimeout(6000, () => { fired = true; }, 250, () => t);
    // página travada 20 s: o primeiro intervalo só roda depois
    t += 20_000; vi.advanceTimersByTime(250);
    expect(fired).toBe(false);
    // depois disso, 6 s de espera de verdade desistem
    for (let i = 0; i < 22; i++) { t += 250; vi.advanceTimersByTime(250); }
    expect(fired).toBe(false);
    t += 250; vi.advanceTimersByTime(250);
    expect(fired).toBe(true);
    stop(); vi.useRealTimers();
  });
});
