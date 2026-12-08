import { describe, it, expect } from 'vitest';
import { Recoil } from '../src/core/recoil';

describe('Recuo da câmera', () => {
  it('um tiro chuta a mira para cima e ela volta sozinha', () => {
    const r = new Recoil();
    r.kick(0.03, 0, 0.2);
    let max = 0;
    for (let i = 0; i < 12; i++) { r.update(1 / 120); max = Math.max(max, r.pitch); }
    expect(max).toBeGreaterThan(0.01);
    for (let i = 0; i < 240; i++) r.update(1 / 120);
    expect(Math.abs(r.pitch)).toBeLessThan(0.001);
  });

  it('rajada longa não sai do controle (deslocamento limitado)', () => {
    const r = new Recoil();
    let max = 0;
    for (let i = 0; i < 600; i++) { if (i % 12 === 0) r.kick(0.016, 0.006, 0.22); r.update(1 / 120); max = Math.max(max, Math.abs(r.pitch)); }
    expect(max).toBeLessThan(0.2);
  });

  it('tremor some depois de parar de atirar', () => {
    const r = new Recoil();
    r.kick(0.05, 0.01, 1);
    for (let i = 0; i < 240; i++) r.update(1 / 120);
    expect(r.trauma).toBe(0);
    const s = r.shake();
    expect(Math.abs(s.pitch) + Math.abs(s.yaw) + Math.abs(s.roll)).toBe(0);
  });
});

describe('Recoil com FPS baixo', () => {
  it('não explode com passos grandes (10 FPS)', () => {
    const r = new Recoil();
    r.kick(0.06, 0.012, 0.6);
    let peak = 0;
    for (let i = 0; i < 30; i++) { r.update(0.1); peak = Math.max(peak, Math.abs(r.pitch)); }
    expect(peak).toBeLessThan(0.2);
    expect(Math.abs(r.pitch)).toBeLessThan(1e-3);
  });
});
