import { describe, it, expect } from 'vitest';
import { DynamicResolution } from '../src/core/dynamicResolution';

const feed = (d: DynamicResolution, ms: number, n: number) => { let changed = 0; for (let i = 0; i < n; i++) if (d.push(ms)) changed++; return changed; };

describe('Resolução automática', () => {
  it('começa em 100%', () => { expect(new DynamicResolution().scale).toBe(1); });

  it('baixa a resolução quando o quadro passa do alvo (60 FPS)', () => {
    const d = new DynamicResolution();
    feed(d, 30, 120);
    expect(d.scale).toBeLessThan(1);
  });

  it('nunca desce do mínimo', () => {
    const d = new DynamicResolution();
    feed(d, 200, 5000);
    expect(d.scale).toBeGreaterThanOrEqual(d.min);
  });

  it('volta a subir quando sobra tempo, sem passar de 100%', () => {
    const d = new DynamicResolution();
    feed(d, 30, 300);
    const low = d.scale;
    feed(d, 6, 3000);
    expect(d.scale).toBeGreaterThan(low);
    expect(d.scale).toBeLessThanOrEqual(1);
  });

  it('não fica oscilando com FPS estável perto do alvo', () => {
    const d = new DynamicResolution();
    expect(feed(d, 15, 2000)).toBe(0);
  });

  it('ignora um engasgo isolado', () => {
    const d = new DynamicResolution();
    feed(d, 10, 50); d.push(500); feed(d, 10, 50);
    expect(d.scale).toBe(1);
  });
});
