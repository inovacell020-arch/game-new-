// Resolução automática: mede o tempo dos quadros e ajusta a escala de
// resolução para manter ~60 FPS. Usa a mediana de uma janela de quadros,
// então um engasgo isolado (ex.: aba trocada) não derruba a resolução.

export class DynamicResolution {
  scale = 1;
  readonly min = 0.6;
  private samples: number[] = [];

  constructor(readonly targetMs = 1000 / 60, private window = 30) {}

  reset() { this.scale = 1; this.samples = []; }

  /** Registra um quadro; retorna true quando a escala mudou. */
  push(frameMs: number): boolean {
    this.samples.push(frameMs);
    if (this.samples.length < this.window) return false;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.samples = [];
    const before = this.scale;
    if (median > this.targetMs * 1.15) this.scale = Math.max(this.min, this.scale - 0.1);
    else if (median < this.targetMs * 0.75) this.scale = Math.min(1, this.scale + 0.05);
    this.scale = Math.round(this.scale * 100) / 100;
    return this.scale !== before;
  }
}
