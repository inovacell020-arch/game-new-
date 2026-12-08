import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRENADE_RADIUS, GrenadeSim, type LiveGrenade } from '../src/core/grenades';
import { GRENADES } from '../src/core/weapons';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function run(sim: GrenadeSim, seconds: number) {
  const popped: LiveGrenade[] = [], bounces: number[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) sim.update(1 / 60, { detonate: (g) => popped.push(g), bounce: (_g, s) => bounces.push(s) });
  return { popped, bounces };
}

describe('Granadas lançadas', () => {
  it('cai, quica no chão, para e estoura no tempo do pavio', () => {
    const sim = new GrenadeSim([]);
    sim.throw(GRENADES['gren-frag'], V(0, 1.5, 0), V(0, 2, -10));
    const early = run(sim, 2.3);
    expect(early.popped).toHaveLength(0);
    expect(early.bounces.length).toBeGreaterThan(0);
    const g = sim.live[0];
    expect(g.pos.y).toBeGreaterThanOrEqual(GRENADE_RADIUS - 1e-6);
    expect(g.pos.z).toBeLessThan(-5);
    expect(g.resting).toBe(true);
    const late = run(sim, 0.3);
    expect(late.popped).toHaveLength(1);
    expect(sim.live).toHaveLength(0);
  });
  it('rebate na parede em vez de atravessar', () => {
    const wall = new THREE.Box3(V(-5, 0, -3.5), V(5, 4, -3));
    const sim = new GrenadeSim([wall]);
    sim.throw(GRENADES['gren-flash'], V(0, 1.2, 0), V(0, 0.5, -14));
    run(sim, 1.2);
    expect(sim.live[0].pos.z).toBeGreaterThan(-3);
  });
  it('fica dentro dos limites do mapa', () => {
    const bounds = new THREE.Box3(V(-10, 0, -10), V(10, 20, 10));
    const sim = new GrenadeSim([], bounds);
    sim.throw(GRENADES['gren-frag'], V(0, 1.5, 0), V(40, 3, 0));
    run(sim, 2);
    expect(sim.live[0].pos.x).toBeLessThanOrEqual(10);
  });
  it('fumaça estoura logo que para de rolar, antes do tempo máximo', () => {
    const sim = new GrenadeSim([]);
    sim.throw(GRENADES['gren-smoke'], V(0, 0.3, 0), V(0, 0, -1));
    const { popped } = run(sim, 1.6);
    expect(popped).toHaveLength(1);
    expect(popped[0].age).toBeLessThan(GRENADES['gren-smoke'].fuse);
  });
  it('nasce encostada numa caixa: é empurrada para fora', () => {
    const box = new THREE.Box3(V(-1, 0, -1), V(1, 1, 1));
    const sim = new GrenadeSim([box]);
    const g = sim.throw(GRENADES['gren-frag'], V(0.98, 0.5, 0), V(0, 0, 0));
    expect(g.pos.x).toBeGreaterThanOrEqual(1 + GRENADE_RADIUS - 1e-6);
  });
});
