// Resolução automática: mede o tempo dos quadros e ajusta a escala de
// resolução para manter ~60 FPS.
//
// - Usa a mediana de uma janela de quadros: um engasgo isolado não conta.
// - Depois de baixar, só sobe de novo após algumas janelas boas seguidas, e a
//   espera dobra se subir e precisar baixar de novo (sem ficar oscilando).
// - Se chegar na escala mínima e o tempo do quadro não melhorar, a resolução
//   não era o gargalo (tela de 30/50 Hz, CPU lenta, aba em segundo plano):
//   volta para 100% e desliga o ajuste nesta sessão.
// - Ignora alguns quadros logo após mudar a resolução.

export class DynamicResolution {
  scale = 1;
  readonly min = 0.6;
  disabled = false;
  private samples: number[] = [];
  private skip = 0;
  private goodWindows = 0;
  private waitWindows = 2;
  private baseline = 0;

  constructor(readonly targetMs = 1000 / 60, private window = 30) {}

  reset() {
    this.scale = 1; this.samples = []; this.skip = 0; this.goodWindows = 0;
    this.waitWindows = 2; this.baseline = 0; this.disabled = false;
  }

  /** Registra um quadro; retorna true quando a escala mudou. */
  push(frameMs: number): boolean {
    if (this.disabled) return false;
    if (this.skip > 0) { this.skip--; return false; }
    this.samples.push(frameMs);
    if (this.samples.length < this.window) return false;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.samples = [];
    const before = this.scale;

    if (median > this.targetMs * 1.15) {
      this.goodWindows = 0;
      if (this.scale === 1) this.baseline = median;
      if (this.scale <= this.min) {
        if (median >= this.baseline * 0.9) { this.scale = 1; this.disabled = true; } // resolução não ajuda
      } else {
        this.scale = Math.max(this.min, this.scale - 0.1);
      }
    } else if (this.scale < 1 && median <= this.targetMs * 1.05) {
      if (++this.goodWindows >= this.waitWindows) {
        this.scale = Math.min(1, this.scale + 0.05);
        this.goodWindows = 0;
        this.waitWindows = Math.min(16, this.waitWindows * 2);
      }
    }
    this.scale = Math.round(this.scale * 100) / 100;
    if (this.scale !== before) { this.skip = 10; return true; }
    return false;
  }
}
