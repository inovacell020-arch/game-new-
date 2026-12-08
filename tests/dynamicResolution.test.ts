import { describe, it, expect } from 'vitest';
import { DynamicResolution } from '../src/core/dynamicResolution';

const feed = (d: DynamicResolution, ms: number | ((scale: number) => number), n: number) => {
  let changed = 0;
  for (let i = 0; i < n; i++) if (d.push(typeof ms === 'number' ? ms : ms(d.scale))) changed++;
  return changed;
};
/** placa de vídeo simulada: tempo proporcional à área (escala²), preso ao vsync de 60 Hz */
const gpu = (fullMs: number) => (s: number) => Math.max(1000 / 60, fullMs * s * s);

describe('Resolução automática', () => {
  it('começa em 100%', () => { expect(new DynamicResolution().scale).toBe(1); });

  it('baixa a resolução quando a placa não dá conta de 60 FPS', () => {
    const d = new DynamicResolution();
    feed(d, gpu(25), 400);
    expect(d.scale).toBeLessThan(1);
    expect(d.scale).toBeGreaterThanOrEqual(d.min);
  });

  it('volta a subir quando a cena fica leve, mesmo com vsync em 16,7 ms', () => {
    const d = new DynamicResolution();
    feed(d, gpu(25), 400);
    const low = d.scale;
    feed(d, 1000 / 60, 6000);
    expect(d.scale).toBeGreaterThan(low);
    expect(d.scale).toBe(1);
  });

  it('não fica oscilando com FPS estável perto do alvo', () => {
    const d = new DynamicResolution();
    expect(feed(d, 16.7, 3000)).toBe(0);
  });

  it('ignora um engasgo isolado', () => {
    const d = new DynamicResolution();
    feed(d, 10, 50); d.push(500); feed(d, 10, 50);
    expect(d.scale).toBe(1);
  });

  it('em tela de 30 Hz (resolução não ajuda) volta para 100% e para de mexer', () => {
    const d = new DynamicResolution();
    feed(d, 33.3, 2000);
    expect(d.scale).toBe(1);
    expect(d.disabled).toBe(true);
  });

  it('com placa fraca, estabiliza sem ficar trocando toda hora', () => {
    const d = new DynamicResolution();
    feed(d, gpu(25), 600);
    expect(feed(d, gpu(25), 3000)).toBeLessThan(12);
  });
});
