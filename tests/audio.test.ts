import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { airCutoff, distanceGain } from '../src/game/audio';
import { SOUND_FILES } from '../src/game/soundBank';

describe('som no espaço', () => {
  it('quanto mais longe, mais baixo e mais abafado', () => {
    let lastG = Infinity, lastF = Infinity;
    for (const d of [0, 5, 20, 50, 100, 200]) {
      const g = distanceGain(d, 0.045, false), f = airCutoff(d, false);
      expect(g).toBeLessThanOrEqual(lastG); expect(f).toBeLessThanOrEqual(lastF);
      lastG = g; lastF = f;
    }
    expect(airCutoff(200, false)).toBeGreaterThanOrEqual(1100); // longe ainda se ouve o estrondo
  });
  it('atrás de parede fica abafado e mais baixo', () => {
    expect(airCutoff(5, true)).toBeLessThan(airCutoff(5, false));
    expect(distanceGain(5, 0.045, true)).toBeLessThan(distanceGain(5, 0.045, false));
  });
});

describe('arquivos de som', () => {
  const files = Object.values(SOUND_FILES).flat() as string[];
  it('todo arquivo listado existe e está nos créditos', () => {
    const credits = files.length ? readFileSync('public/sons/CREDITOS.md', 'utf8') : '';
    for (const f of files) {
      expect(existsSync(`public/sons/${f}`), f).toBe(true);
      expect(credits.includes(f), `${f} sem crédito`).toBe(true);
    }
  });
});
