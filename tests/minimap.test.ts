import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { minimapShapes, toRadar } from '../src/game/minimapShapes';
import { buildLevel, MAP_IDS } from '../src/world/level';

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));

describe('mini mapa', () => {
  it('separa piso, cobertura baixa, parede, plataforma alta, teto e vão', () => {
    const floor = box(-10, -0.3, -10, 10, 0, 10);
    const crate = box(0, 0, 0, 1, 1.1, 1);
    const wall = box(2, 0, 0, 2.3, 4, 5);
    const deck = box(4, 2.5, 0, 8, 2.8, 3);
    const roof = box(-10, 7, -10, 10, 7.3, 10);
    const gap = box(-3, -0.5, -3, 3, 0.06, -1);
    const out = minimapShapes([floor, crate, wall, deck, roof, gap], [gap]);
    expect(out.map((r) => r.kind)).toEqual(['void', 'deck', 'low', 'wall']);
  });

  it('frente do jogador fica para cima e a direita dele à direita', () => {
    for (const yaw of [0, 0.7, -2, Math.PI]) {
      const fwd = toRadar(-Math.sin(yaw), -Math.cos(yaw), yaw, 1);
      expect(fwd[0]).toBeCloseTo(0); expect(fwd[1]).toBeCloseTo(-1);
      const right = toRadar(Math.cos(yaw), -Math.sin(yaw), yaw, 1);
      expect(right[0]).toBeCloseTo(1); expect(right[1]).toBeCloseTo(0);
    }
  });

  it.each(MAP_IDS)('%s tem paredes no mini mapa e os pontos de bomba dentro dos limites', (id) => {
    const l = buildLevel(id);
    const shapes = minimapShapes(l.colliders, l.voids, l.bounds);
    expect(shapes.filter((s) => s.kind === 'wall').length).toBeGreaterThan(10);
    for (const s of l.sites) expect(l.bounds.containsPoint(s.box.getCenter(new THREE.Vector3()).setY(1))).toBe(true);
    if (id === 'telhado') expect(shapes.some((s) => s.kind === 'void')).toBe(true);
  }, 30000);
});
