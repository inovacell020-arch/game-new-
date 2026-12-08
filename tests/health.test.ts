import { describe, expect, it } from 'vitest';
import { Health } from '../src/core/health';

describe('Vida', () => {
  it('dano mata no zero e não passa disso', () => {
    const h = new Health(100);
    expect(h.damage(60)).toBe(false);
    expect(h.damage(60)).toBe(true);
    expect(h.hp).toBe(0);
    expect(h.damage(10)).toBe(false);
  });
  it('regenera só depois de um tempo sem dano', () => {
    const h = new Health(100, 5, 10);
    h.damage(50);
    h.update(4); expect(h.hp).toBe(50);
    h.update(2); expect(h.hp).toBeGreaterThan(50);
    for (let i = 0; i < 100; i++) h.update(0.1);
    expect(h.hp).toBe(100);
  });
  it('morto não regenera', () => {
    const h = new Health(100);
    h.damage(100); h.update(60);
    expect(h.dead).toBe(true);
  });
});
