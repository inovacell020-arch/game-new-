import { describe, expect, it } from 'vitest';
import { KillStreak, MULTI_WINDOW } from '../src/game/announcer';

describe('locutor de abates', () => {
  it('primeiro abate, depois abate duplo e triplo dentro da janela', () => {
    const k = new KillStreak();
    expect(k.kill(0, false)?.text).toBe('Primeiro abate');
    expect(k.kill(1, false)?.text).toBe('Abate duplo');
    expect(k.kill(2, false)?.text).toBe('Abate triplo');
  });
  it('fora da janela não soma; tiro na cabeça avisa', () => {
    const k = new KillStreak();
    k.kill(0, false);
    expect(k.kill(MULTI_WINDOW + 1, false)).toBeNull();
    expect(k.kill(MULTI_WINDOW * 3, true)?.text).toBe('Em sequência'); // 3º sem morrer vence a cabeça
    expect(k.kill(MULTI_WINDOW * 5, true)?.text).toBe('Na cabeça');
  });
  it('morrer zera a sequência, mas o primeiro abate só aparece uma vez', () => {
    const k = new KillStreak();
    for (let i = 0; i < 4; i++) k.kill(i * 10, false);
    expect(k.kill(40, false)?.text).toBe('Ninguém segura'); // 5 sem morrer
    k.died();
    expect(k.kill(50, false)).toBeNull();
    expect(k.kill(51, false)?.text).toBe('Abate duplo');
  });
  it('cinco ou mais de uma vez é o máximo', () => {
    const k = new KillStreak();
    let last;
    for (let i = 0; i < 7; i++) last = k.kill(i * 0.5, false);
    expect(last?.level).toBe(5);
  });
});
