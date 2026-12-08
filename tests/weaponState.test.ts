import { describe, it, expect } from 'vitest';
import { WeaponState } from '../src/core/weaponState';

const rifle = () => new WeaponState({ magSize: 30, reserve: 90, fireInterval: 0.1, reloadTime: 1.5 });

describe('WeaponState', () => {
  it('começa com o carregador cheio', () => {
    const w = rifle();
    expect(w.ammo).toBe(30);
    expect(w.reserve).toBe(90);
  });

  it('respeita a cadência de tiro, independente do FPS', () => {
    const a = rifle(), b = rifle();
    a.trigger = b.trigger = true;
    let shotsA = 0, shotsB = 0;
    for (let i = 0; i < 30; i++) shotsA += a.update(1 / 30);   // 1 s a 30 FPS
    for (let i = 0; i < 144; i++) shotsB += b.update(1 / 144); // 1 s a 144 FPS
    expect(shotsA).toBe(10);
    expect(shotsB).toBe(10);
  });

  it('gasta uma bala por tiro e não atira sem gatilho', () => {
    const w = rifle();
    expect(w.update(0.5)).toBe(0);
    w.trigger = true;
    expect(w.update(0.016)).toBe(1);
    expect(w.ammo).toBe(29);
  });

  it('recarrega sozinho quando o carregador esvazia e transfere a munição certa', () => {
    const w = rifle();
    w.trigger = true;
    let shots = 0;
    for (let i = 0; i < 400; i++) shots += w.update(0.01);
    expect(shots).toBe(30);
    expect(w.reloading).toBe(true);
    w.trigger = false;
    w.update(1.6);
    expect(w.reloading).toBe(false);
    expect(w.ammo).toBe(30);
    expect(w.reserve).toBe(60);
  });

  it('recarga parcial só tira da reserva o que falta', () => {
    const w = rifle();
    w.trigger = true;
    for (let i = 0; i < 5; i++) w.update(0.1);
    w.trigger = false;
    expect(w.ammo).toBe(25);
    expect(w.reload()).toBe(true);
    w.update(2);
    expect(w.ammo).toBe(30);
    expect(w.reserve).toBe(85);
  });

  it('não recarrega com carregador cheio ou sem reserva', () => {
    const w = rifle();
    expect(w.reload()).toBe(false);
    const empty = new WeaponState({ magSize: 30, reserve: 0, fireInterval: 0.1, reloadTime: 1 });
    empty.trigger = true; empty.update(0.2); empty.trigger = false;
    expect(empty.reload()).toBe(false);
  });

  it('não atira durante a recarga', () => {
    const w = rifle();
    w.trigger = true; w.update(0.1); w.trigger = false;
    w.reload();
    w.trigger = true;
    expect(w.update(0.5)).toBe(0);
    expect(w.ammo).toBe(29);
  });

  it('com tudo vazio, para de atirar e não entra em recarga infinita', () => {
    const w = new WeaponState({ magSize: 2, reserve: 0, fireInterval: 0.1, reloadTime: 1 });
    w.trigger = true;
    let shots = 0;
    for (let i = 0; i < 100; i++) shots += w.update(0.05);
    expect(shots).toBe(2);
    expect(w.reloading).toBe(false);
  });
});

describe('Semiautomática', () => {
  const pistol = () => new WeaponState({ magSize: 15, reserve: 30, fireInterval: 0.14, reloadTime: 1, automatic: false });

  it('segurar o gatilho dá um tiro só', () => {
    const w = pistol();
    w.trigger = true;
    let shots = 0;
    for (let i = 0; i < 120; i++) shots += w.update(1 / 60);
    expect(shots).toBe(1);
  });

  it('soltar e apertar de novo atira, respeitando a cadência mínima', () => {
    const w = pistol();
    let shots = 0;
    for (let i = 0; i < 10; i++) {
      w.trigger = true; shots += w.update(0.02);
      w.trigger = false; w.update(0.02);
    }
    // 10 apertos em 0,4 s, cadência 0,14 s → no máximo 3 tiros
    expect(shots).toBe(3);
  });
});
