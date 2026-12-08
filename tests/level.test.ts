import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildLevel, MAP_IDS, type Level } from '../src/world/level';
import { PhysicsWorld } from '../src/core/physics';
import { PLAYER } from '../src/core/player';
import { openPoints, coverPointsFrom } from '../src/core/bots';

const cache = new Map<string, Level>();
const get = (id: string) => { if (!cache.has(id)) cache.set(id, buildLevel(id)); return cache.get(id)!; };
const bodyAt = (s: THREE.Vector3) => new THREE.Box3(new THREE.Vector3(s.x - PLAYER.radius, s.y + 0.01, s.z - PLAYER.radius), new THREE.Vector3(s.x + PLAYER.radius, s.y + PLAYER.stand, s.z + PLAYER.radius));

describe.each(MAP_IDS)('Mapa %s', (id) => {
  it('tem colisores e todos ficam dentro do perímetro', () => {
    const level = get(id);
    expect(level.id).toBe(id);
    expect(level.colliders.length).toBeGreaterThan(50);
    const outer = level.bounds.clone().expandByScalar(1);
    for (const c of level.colliders) expect(outer.containsBox(c), JSON.stringify(c)).toBe(true);
  });

  it('nenhum ponto de nascimento fica dentro de algo', () => {
    const level = get(id);
    const all = [...level.spawns, ...level.teamSpawns.a, ...level.teamSpawns.b];
    expect(level.teamSpawns.a.length).toBeGreaterThanOrEqual(5);
    expect(level.teamSpawns.b.length).toBeGreaterThanOrEqual(5);
    for (const s of all) {
      expect(level.bounds.containsPoint(s)).toBe(true);
      for (const c of level.colliders) expect(c.intersectsBox(bodyAt(s)), `spawn ${s.toArray()} em ${JSON.stringify(c)}`).toBe(false);
    }
  });

  it('ninguém escapa do mapa correndo e pulando em qualquer direção', () => {
    const level = get(id);
    for (const s of [...level.spawns, level.teamSpawns.a[0], level.teamSpawns.b[0]]) for (let a = 0; a < 8; a++) {
      const w = new PhysicsWorld(level.colliders, s.clone());
      w.player.setInput({ forward: 1, right: 0, jump: true, crouch: false, sprint: true, yaw: (a / 8) * Math.PI * 2 });
      for (let i = 0; i < 60 * 15; i++) w.update(1 / 60);
      expect(level.bounds.containsPoint(w.player.feet), `spawn ${s.toArray()} dir ${a}`).toBe(true);
    }
  });

  it('tem pontos A e B livres para plantar e pontos de caminho para os bots', () => {
    const level = get(id);
    expect(level.sites.map((s) => s.id)).toEqual(['A', 'B']);
    for (const site of level.sites) {
      const c = site.box.getCenter(new THREE.Vector3()).setY(0);
      // ponto em cima de um degrau/palco baixo: fica em cima dele
      for (const k of level.colliders) if (k.max.y <= 0.5 && k.min.x <= c.x && k.max.x >= c.x && k.min.z <= c.z && k.max.z >= c.z) c.y = Math.max(c.y, k.max.y);
      const free = level.colliders.every((k) => !k.intersectsBox(bodyAt(c)));
      expect(free, `centro do ponto ${site.id}`).toBe(true);
    }
    const wp = openPoints(level.colliders, level.bounds);
    expect(wp.length).toBeGreaterThan(60);
    expect(coverPointsFrom(level.colliders, level.bounds).length).toBeGreaterThan(80);
  });

  it('os dois times conseguem chegar um no outro andando (mapa conectado)', () => {
    // busca em largura na grade de pontos livres (passo 1 m), vizinhos sem nada no meio
    const level = get(id);
    const pts = openPoints(level.colliders, level.bounds, 1, 0.4);
    const key = (p: THREE.Vector3) => `${Math.round(p.x * 2)},${Math.round(p.z * 2)}`;
    const set = new Map(pts.map((p) => [key(p), p]));
    const near = (s: THREE.Vector3) => pts.reduce((a, p) => (p.distanceToSquared(s) < a.distanceToSquared(s) ? p : a));
    const start = near(level.teamSpawns.a[0]);
    const seen = new Set([key(start)]), q = [start];
    while (q.length) {
      const p = q.pop()!;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = set.get(key(new THREE.Vector3(p.x + dx, 0, p.z + dz)));
        if (n && !seen.has(key(n))) { seen.add(key(n)); q.push(n); }
      }
    }
    for (const t of [...level.teamSpawns.b, ...level.sites.map((s) => s.box.getCenter(new THREE.Vector3()).setY(0))])
      expect(seen.has(key(near(t))), `chega em ${t.toArray()}`).toBe(true);
  });
});

describe('Mapa Porto', () => {
  it('a escada leva ao mezanino do armazém', () => {
    const level = get('porto');
    const w = new PhysicsWorld(level.colliders, new THREE.Vector3(2.2, 0, -22.5));
    w.player.setInput({ forward: 1, right: 0, jump: false, crouch: false, sprint: false, yaw: Math.PI / 2 });
    for (let i = 0; i < 60 * 2.5; i++) w.update(1 / 60);
    expect(w.player.feet.y).toBeGreaterThan(3.2);
  });

  it('mapa desconhecido vira Porto', () => {
    expect(buildLevel('nao-existe').id).toBe('porto');
  });
});

describe('Lobby x jogo', () => {
  it('todo mapa jogável do lobby existe no jogo (e vice-versa)', async () => {
    const { MAPS } = await import('../src/lobby/data');
    expect(MAPS.filter((m) => m.playable).map((m) => m.id).sort()).toEqual([...MAP_IDS].sort());
  });
});
