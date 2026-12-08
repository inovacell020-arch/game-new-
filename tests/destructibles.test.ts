import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Destructibles, type BreakEvent } from '../src/world/destructibles';
import type { Props } from '../src/world/level';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const mats = () => ({ wood: new THREE.MeshStandardMaterial(), barrel: new THREE.MeshStandardMaterial(), glass: new THREE.MeshStandardMaterial() });

function setup(p: Partial<Props>, extra: THREE.Box3[] = []) {
  const props: Props = { crates: [], barrels: [], panes: [], materials: mats(), ...p };
  const colliders = [...extra, ...props.crates, ...props.barrels.map((b) => b.box), ...props.panes];
  const d = new Destructibles(colliders, props);
  const events: BreakEvent[] = [];
  d.onBreak = (e) => events.push(e);
  return { d, colliders, events };
}

describe('Destructibles', () => {
  it('caixa quebra depois de dano suficiente e sai dos colisores', () => {
    const crate = new THREE.Box3(V(-0.5, 0, -0.5), V(0.5, 1, 0.5));
    const { d, colliders, events } = setup({ crates: [crate] });
    expect(d.hit(crate, V(0, 0, -1), 60)).toBe(false);
    expect(colliders).toContain(crate);
    expect(d.hit(crate, V(0, 0, -1), 60)).toBe(true);
    expect(colliders).not.toContain(crate);
    expect(events.map((e) => e.kind)).toEqual(['crate']);
    expect(d.has(crate)).toBe(false);
    expect(d.hit(crate, V(0, 0, -1), 100)).toBe(false); // já quebrada
  });

  it('vidro quebra com um tiro', () => {
    const pane = new THREE.Box3(V(0, 4, 0), V(3, 5, 0.04));
    const { d, colliders } = setup({ panes: [pane] });
    expect(d.kindOf(pane)).toBe('glass');
    expect(d.hit(pane, V(0, 0, 1), 1)).toBe(true);
    expect(colliders).not.toContain(pane);
  });

  it('caixa empilhada cai até o chão quando a de baixo quebra', () => {
    const low = new THREE.Box3(V(-0.5, 0, -0.5), V(0.5, 1, 0.5));
    const top = new THREE.Box3(V(-0.4, 1, -0.4), V(0.4, 1.8, 0.4));
    const { d } = setup({ crates: [low, top] });
    d.hit(low, V(0, 0, -1), 200);
    for (let i = 0; i < 120; i++) d.update(1 / 60);
    expect(top.min.y).toBeCloseTo(0, 5);
    expect(top.max.y).toBeCloseTo(0.8, 5);
  });

  it('pilha de três: a de cima para em cima da do meio', () => {
    const a = new THREE.Box3(V(-0.5, 0, -0.5), V(0.5, 1, 0.5));
    const b = new THREE.Box3(V(-0.5, 1, -0.5), V(0.5, 2, 0.5));
    const c = new THREE.Box3(V(-0.5, 2, -0.5), V(0.5, 3, 0.5));
    const { d } = setup({ crates: [a, b, c] });
    d.hit(a, V(0, 0, -1), 200);
    for (let i = 0; i < 240; i++) d.update(1 / 60);
    expect(b.min.y).toBeCloseTo(0, 5);
    expect(c.min.y).toBeCloseTo(1, 5);
  });

  it('barril tomba para o lado do tiro e o colisor fica deitado', () => {
    const box = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const { d, colliders } = setup({ barrels: [{ box, color: 0xff0000 }] });
    expect(d.hit(box, V(1, 0, 0), 60)).toBe(true);
    expect(colliders).toContain(box);
    expect(box.max.y).toBeCloseTo(0.6);
    expect(box.max.x).toBeCloseTo(1.2);
    expect(box.min.x).toBeCloseTo(0.3); // deitado a partir da borda onde girou
    for (let i = 0; i < 60; i++) d.update(1 / 60);
  });

  it('barril sem espaço para o lado do tiro tomba para outro lado', () => {
    const box = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const wall = new THREE.Box3(V(0.31, 0, -5), V(1, 3, 5));
    const { d } = setup({ barrels: [{ box, color: 0 }] }, [wall]);
    d.hit(box, V(1, 0, 0), 60);
    expect(box.max.x).toBeLessThanOrEqual(0.31);
    expect(box.max.y).toBeCloseTo(0.6);
  });

  it('barril não tomba em cima do jogador', () => {
    const box = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const { d } = setup({ barrels: [{ box, color: 0 }] });
    d.playerBox = () => new THREE.Box3(V(0.5, 0, -0.35), V(1.2, 1.75, 0.35));
    d.hit(box, V(1, 0, 0), 60);
    expect(box.min.x).toBeLessThan(-0.3 + 1e-6);
    expect(box.max.x).toBeLessThan(0.5);
  });

  it('barril cercado não tomba nem dispara o efeito de quebra', () => {
    const box = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const walls = [new THREE.Box3(V(0.31, 0, -5), V(1, 3, 5)), new THREE.Box3(V(-1, 0, -5), V(-0.31, 3, 5)),
      new THREE.Box3(V(-5, 0, 0.31), V(5, 3, 1)), new THREE.Box3(V(-5, 0, -1), V(5, 3, -0.31))];
    const { d, events } = setup({ barrels: [{ box, color: 0 }] }, walls);
    expect(d.hit(box, V(1, 0, 0), 60)).toBe(false);
    expect(events).toEqual([]);
    expect(box.max.y).toBeCloseTo(0.9);
    walls.length = 0;
  });

  it('caixa que cai para em cima do jogador e continua caindo quando ele sai', () => {
    const low = new THREE.Box3(V(-0.5, 0, -0.5), V(0.5, 1, 0.5));
    const top = new THREE.Box3(V(-0.5, 1, -0.5), V(0.5, 2, 0.5));
    const { d } = setup({ crates: [low, top] });
    let player: THREE.Box3 | null = new THREE.Box3(V(-0.35, 0, -0.35), V(0.35, 0.9, 0.35));
    d.playerBox = () => player;
    d.hit(low, V(0, 0, -1), 200);
    for (let i = 0; i < 60; i++) d.update(1 / 60);
    expect(top.min.y).toBeCloseTo(0.9, 5);
    player = null;
    for (let i = 0; i < 60; i++) d.update(1 / 60);
    expect(top.min.y).toBeCloseTo(0, 5);
  });

  it('barril vermelho explode, quebra a caixa perto e acende o outro barril vermelho em cadeia', () => {
    const red1 = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const red2 = new THREE.Box3(V(1.2, 0, -0.3), V(1.8, 0.9, 0.3));
    const far = new THREE.Box3(V(20, 0, 20), V(20.6, 0.9, 20.6));
    const crate = new THREE.Box3(V(-0.5, 0, 1), V(0.5, 1, 2));
    const { d, colliders, events } = setup({ crates: [crate], barrels: [{ box: red1, color: 0, explosive: true }, { box: red2, color: 0, explosive: true }, { box: far, color: 0, explosive: true }] });
    expect(d.hit(red1, V(1, 0, 0), 60)).toBe(true);
    expect(events.map((e) => e.kind)).toEqual(['explosion', 'crate']);
    expect(colliders).not.toContain(red1);
    expect(colliders).not.toContain(crate);
    expect(colliders).toContain(red2); // ainda não: a cadeia tem um atraso curto
    for (let i = 0; i < 30; i++) d.update(1 / 60);
    expect(colliders).not.toContain(red2);
    expect(events.filter((e) => e.kind === 'explosion')).toHaveLength(2);
    expect(colliders).toContain(far);
  });

  it('explosão não atravessa parede', () => {
    const red = new THREE.Box3(V(-0.3, 0, -0.3), V(0.3, 0.9, 0.3));
    const wall = new THREE.Box3(V(0.8, 0, -3), V(1.0, 4, 3));
    const crate = new THREE.Box3(V(1.5, 0, -0.5), V(2.5, 1, 0.5));
    const { d, colliders } = setup({ crates: [crate], barrels: [{ box: red, color: 0, explosive: true }] }, [wall]);
    d.hit(red, V(1, 0, 0), 100);
    expect(colliders).toContain(crate);
  });
});
