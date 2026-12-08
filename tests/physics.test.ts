import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { PhysicsWorld } from '../src/core/physics';
import { PLAYER } from '../src/core/player';


const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));

function sim(world: PhysicsWorld, seconds: number, fps: number, input: Partial<Parameters<PhysicsWorld['player']['setInput']>[0]> = {}) {
  world.player.setInput({ forward: 0, right: 0, jump: false, crouch: false, sprint: false, yaw: 0, ...input });
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) world.update(1 / fps);
}

describe('Física do jogador', () => {
  it('cai e fica parado no chão', () => {
    const w = new PhysicsWorld([], new THREE.Vector3(0, 3, 0));
    sim(w, 2, 60);
    expect(w.player.feet.y).toBeCloseTo(0, 1);
    expect(w.player.grounded).toBe(true);
  });

  it('anda para frente (yaw 0 = -Z) na velocidade de caminhada', () => {
    const w = new PhysicsWorld([], new THREE.Vector3(0, 0, 0));
    sim(w, 0.3, 60);
    sim(w, 1, 60, { forward: 1 });
    expect(w.player.feet.z).toBeLessThan(-PLAYER.walk * 0.7);
    expect(Math.abs(w.player.feet.x)).toBeLessThan(0.01);
  });

  it('não atravessa parede', () => {
    const w = new PhysicsWorld([box(-5, 0, -2.2, 5, 3, -2)], new THREE.Vector3(0, 0, 0));
    sim(w, 3, 60, { forward: 1, sprint: true });
    expect(w.player.feet.z).toBeGreaterThan(-2 + PLAYER.radius - 0.05);
  });

  it('não atravessa parede fina mesmo com FPS muito baixo', () => {
    const w = new PhysicsWorld([box(-5, 0, -2.1, 5, 3, -2)], new THREE.Vector3(0, 0, 0));
    sim(w, 3, 8, { forward: 1, sprint: true });
    expect(w.player.feet.z).toBeGreaterThan(-2.1);
  });

  it('sobe degrau baixo (escada) mas não caixa alta', () => {
    const step = new PhysicsWorld([box(-5, 0, -12, 5, 0.3, -1)], new THREE.Vector3(0, 0, 0));
    sim(step, 0.3, 60); sim(step, 1.5, 60, { forward: 1 });
    expect(step.player.feet.y).toBeGreaterThan(0.25);
    const wall = new PhysicsWorld([box(-5, 0, -12, 5, 1.2, -1)], new THREE.Vector3(0, 0, 0));
    sim(wall, 0.3, 60); sim(wall, 1.5, 60, { forward: 1 });
    expect(wall.player.feet.y).toBeLessThan(0.1);
  });

  it('pula só quando está no chão e consegue subir numa caixa de 1 m', () => {
    const w = new PhysicsWorld([box(-1, 0, -12, 1, 1, -1.2)], new THREE.Vector3(0, 0, 0));
    sim(w, 0.3, 60);
    sim(w, 0.15, 60, { forward: 1, jump: true });
    sim(w, 1.0, 60, { forward: 1 });
    expect(w.player.feet.y).toBeGreaterThan(0.9);
  });

  it('o resultado é o mesmo a 30 e a 144 FPS (passo fixo)', () => {
    const a = new PhysicsWorld([], new THREE.Vector3(0, 0, 0));
    const b = new PhysicsWorld([], new THREE.Vector3(0, 0, 0));
    sim(a, 2, 30, { forward: 1, right: 1 });
    sim(b, 2, 144, { forward: 1, right: 1 });
    expect(a.player.feet.distanceTo(b.player.feet)).toBeLessThan(0.15);
  });

  it('agachado não consegue levantar embaixo de teto baixo', () => {
    const w = new PhysicsWorld([box(-3, 1.4, -3, 3, 1.6, 3)], new THREE.Vector3(0, 0, 5));
    sim(w, 0.3, 60);
    sim(w, 2.2, 60, { forward: 1, crouch: true });
    expect(w.player.feet.z).toBeLessThan(1);
    sim(w, 0.5, 60, { crouch: false });
    expect(w.player.height).toBeLessThan(PLAYER.stand);
  });

  it('raio de tiro acerta a parede com ponto e normal corretos e ignora caixas que contêm a origem', () => {
    const w = new PhysicsWorld([box(-5, 0, -6, 5, 3, -5)], new THREE.Vector3(0, 0, 0));
    sim(w, 0.5, 60);
    const hit = w.raycast(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 0, -1), 100);
    expect(hit).not.toBeNull();
    expect(hit!.point.z).toBeCloseTo(-5, 2);
    expect(hit!.normal.z).toBeCloseTo(1, 2);
  });
});

describe('Pulo', () => {
  it('não existe pulo duplo no ar', () => {
    const w = new PhysicsWorld([], new THREE.Vector3(0, 0, 0));
    sim(w, 0.2, 60);
    sim(w, 0.1, 60, { jump: true });
    sim(w, 0.05, 60, { jump: false });
    sim(w, 0.1, 60, { jump: true });
    let maxY = 0;
    w.player.setInput({ forward: 0, right: 0, jump: false, crouch: false, sprint: false, yaw: 0 });
    for (let i = 0; i < 120; i++) { w.update(1 / 60); maxY = Math.max(maxY, w.player.feet.y); }
    expect(maxY).toBeLessThan(PLAYER.jump ** 2 / (2 * PLAYER.gravity) + 0.05);
  });
});

describe('Câmera suave', () => {
  it('renderFeet fica entre o passo anterior e o atual', () => {
    const w = new PhysicsWorld([], new THREE.Vector3(0, 0, 0));
    sim(w, 0.5, 60, { forward: 1 });
    w.update(1 / 240); // meio passo
    const r = w.renderFeet();
    const a = w.player.prevFeet, b = w.player.feet;
    expect(r.z).toBeLessThanOrEqual(Math.max(a.z, b.z) + 1e-9);
    expect(r.z).toBeGreaterThanOrEqual(Math.min(a.z, b.z) - 1e-9);
    expect(w.alpha).toBeGreaterThanOrEqual(0);
    expect(w.alpha).toBeLessThan(1);
  });

  it('raio no chão informa box null; em caixa informa a caixa', () => {
    const wall = new THREE.Box3(new THREE.Vector3(-1, 0, -3), new THREE.Vector3(1, 2, -2));
    const w = new PhysicsWorld([wall], new THREE.Vector3(0, 0, 0));
    expect(w.raycast(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), 50)!.box).toBe(wall);
    expect(w.raycast(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), 50)!.box).toBeNull();
  });
});
