import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Particles } from '../src/game/particles';
import { Chunks } from '../src/game/chunks';

describe('Partículas e pedaços', () => {
  it('nunca passa da capacidade e todas morrem no fim da vida', () => {
    const p = new Particles(50, false);
    for (let i = 0; i < 500; i++) p.spawn({ pos: new THREE.Vector3(), vel: new THREE.Vector3(0, 1, 0), color: 0xffffff, size: 1, life: 0.5 });
    expect(p.count).toBeLessThanOrEqual(50);
    for (let i = 0; i < 60; i++) p.update(1 / 60);
    expect(p.count).toBe(0);
  });

  it('pedaços caem, param no chão e somem', () => {
    const c = new Chunks(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial(), 10, 2);
    let bounces = 0; c.onBounce = () => bounces++;
    c.spawn(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(1, 2, 0));
    for (let i = 0; i < 240; i++) c.update(1 / 120);
    expect(bounces).toBe(1);
    for (let i = 0; i < 240; i++) c.update(1 / 120);
    expect(c.active).toBe(0);
  });
});
