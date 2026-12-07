import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { buildLevel, type Level } from '../src/world/level';
import { PhysicsWorld } from '../src/core/physics';
import { PLAYER } from '../src/core/player';

let level: Level;
beforeAll(() => { level = buildLevel(); });

describe('Mapa Porto', () => {
  it('tem colisores e todos ficam dentro do perímetro', () => {
    expect(level.colliders.length).toBeGreaterThan(50);
    const outer = level.bounds.clone().expandByScalar(1);
    for (const c of level.colliders) expect(outer.containsBox(c), JSON.stringify(c)).toBe(true);
  });

  it('nenhum ponto de nascimento fica dentro de algo', () => {
    for (const s of level.spawns) {
      const body = new THREE.Box3(new THREE.Vector3(s.x - PLAYER.radius, s.y, s.z - PLAYER.radius), new THREE.Vector3(s.x + PLAYER.radius, s.y + PLAYER.stand, s.z + PLAYER.radius));
      for (const c of level.colliders) expect(c.intersectsBox(body), `spawn ${s.toArray()} em ${JSON.stringify(c)}`).toBe(false);
    }
  });

  it('ninguém escapa do mapa correndo em qualquer direção', () => {
    for (const s of level.spawns) for (let a = 0; a < 8; a++) {
      const w = new PhysicsWorld(level.colliders, s.clone());
      w.player.setInput({ forward: 1, right: 0, jump: true, crouch: false, sprint: true, yaw: (a / 8) * Math.PI * 2 });
      for (let i = 0; i < 60 * 15; i++) w.update(1 / 60);
      expect(level.bounds.containsPoint(w.player.feet), `spawn ${s.toArray()} dir ${a}`).toBe(true);
    }
  });

  it('a escada leva ao mezanino do armazém', () => {
    // pé da escada (lado leste), andando para oeste (yaw +90°)
    const w = new PhysicsWorld(level.colliders, new THREE.Vector3(2.2, 0, -22.5));
    w.player.setInput({ forward: 1, right: 0, jump: false, crouch: false, sprint: false, yaw: Math.PI / 2 });
    for (let i = 0; i < 60 * 2.5; i++) w.update(1 / 60);
    expect(w.player.feet.y).toBeGreaterThan(3.2);
  });
});
