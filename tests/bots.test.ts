import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Bot, BOT, coverPointsFrom, openPoints, type BotWorld, type PlayerView } from '../src/core/bots';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** mundo de teste: chão aberto 60x60 com uma mureta opcional */
function world(colliders: THREE.Box3[] = []): BotWorld {
  const bounds = new THREE.Box3(V(-30, 0, -30), V(30, 10, 30));
  const ray = new THREE.Ray(), hit = new THREE.Vector3();
  let seed = 1;
  return {
    colliders,
    waypoints: openPoints(colliders, bounds),
    coverPoints: coverPointsFrom(colliders, bounds),
    los(a, b) {
      const d = b.clone().sub(a), len = d.length();
      ray.set(a, d.divideScalar(len));
      return !colliders.some((c) => ray.intersectBox(c, hit) && hit.distanceTo(a) < len);
    },
    rng: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; },
  };
}
const player = (x: number, z: number, alive = true): PlayerView => ({ eye: V(x, 1.63, z), feet: V(x, 0, z), alive, speed: 0, crouched: false });

describe('Bots', () => {
  it('caixas de acerto: cabeça, tronco e perna; giram com o bot', () => {
    const b = new Bot('A', world(), V(0, 0, 0));
    const shoot = (y: number) => b.hitTest(new THREE.Ray(V(0.1, y, 10), V(0, 0, -1)), 100)?.zone;
    expect(shoot(1.65)).toBe('head');
    expect(shoot(1.2)).toBe('torso');
    expect(shoot(0.4)).toBe('leg');
    expect(shoot(2.2)).toBeUndefined();
    // braço direito fica do lado +x quando olha para -z; virado 180°, fica do lado -x
    const arm = (x: number) => b.hitTest(new THREE.Ray(V(x, 1.2, 10), V(0, 0, -1)), 100)?.zone;
    expect(arm(0.31)).toBe('arm');
    b.yaw = Math.PI;
    expect(arm(-0.31)).toBe('arm');
    expect(b.hitTest(new THREE.Ray(V(0, 1.2, 10), V(0, 0, -1)), 100)!.distance).toBeCloseTo(10 - 0.15, 2);
  });

  it('morre, fica 30 s fora e reaparece longe do jogador', () => {
    const b = new Bot('A', world(), V(0, 0, 0));
    expect(b.damage(150)).toBe(true);
    expect(b.alive).toBe(false);
    const p = player(20, 20);
    for (let t = 0; t < BOT.respawn - 1; t += 0.5) b.update(0.5, p);
    expect(b.alive).toBe(false);
    for (let t = 0; t < 2; t += 0.5) b.update(0.5, p);
    expect(b.alive).toBe(true);
    expect(b.body.feet.distanceTo(p.feet)).toBeGreaterThan(25);
    expect(b.health.hp).toBe(BOT.hp);
  });

  it('caça o jogador mesmo sem vê-lo e atira quando vê', () => {
    const b = new Bot('A', world(), V(-25, 0, -25));
    b.yaw = Math.PI; // de costas
    const p = player(10, 10);
    const d0 = b.body.feet.distanceTo(p.feet);
    let shots = 0;
    for (let i = 0; i < 60 * 12; i++) shots += b.update(1 / 60, p).length;
    expect(b.body.feet.distanceTo(p.feet)).toBeLessThan(d0 - 10);
    expect(shots).toBeGreaterThan(0);
  });

  it('não atira antes do tempo de reação', () => {
    const b = new Bot('A', world(), V(0, 0, 10));
    const p = player(0, 0); // bem na frente (bot olha para -z)
    let shots = 0;
    for (let t = 0; t < BOT.reaction - 0.1; t += 1 / 60) shots += b.update(1 / 60, p).length;
    expect(shots).toBe(0);
  });

  it('ferido corre para uma cobertura que esconde o corpo agachado', () => {
    const wall = new THREE.Box3(V(-2, 0, 4.6), V(2, 1.1, 5)); // mureta entre o bot e o jogador
    const w = world([wall]);
    const b = new Bot('A', w, V(4, 0, 8));
    const p = player(0, -6);
    for (let i = 0; i < 60; i++) b.update(1 / 60, p); // vê e reage
    b.damage(50, p.feet);
    for (let i = 0; i < 60 * 4; i++) b.update(1 / 60, p);
    expect(b.state).toBe('cover');
    // agachado atrás da mureta não é visto
    expect(w.los(b.eye, p.eye) && b.crouching).toBe(false);
  });

  it('o flanqueador escolhe um ponto do lado do jogador', () => {
    const w = world();
    const b = new Bot('B', w, V(0, 0, 15), 'flank');
    const f = b.findFlank(V(0, 0, 0), V(0, 0, 14))!;
    expect(f).not.toBeNull();
    expect(Math.abs(f.x)).toBeGreaterThan(Math.abs(f.z)); // bem de lado em relação à linha bot-jogador
  });

  it('escuta tiros e vai conferir', () => {
    const b = new Bot('A', world(), V(-20, 0, -20));
    b.hear(V(0, 0, 0));
    expect(b.state).toBe('search');
    b.hear(V(200, 0, 0)); // longe demais: ignora (continua no mesmo)
    expect(b.state).toBe('search');
  });

  it('chance de acerto cai com distância e com o jogador correndo/agachado', () => {
    expect(Bot.hitChance(30, 0, false)).toBeLessThan(Bot.hitChance(5, 0, false));
    expect(Bot.hitChance(10, 7, false)).toBeLessThan(Bot.hitChance(10, 0, false));
    expect(Bot.hitChance(10, 0, true)).toBeLessThan(Bot.hitChance(10, 0, false));
  });
});
