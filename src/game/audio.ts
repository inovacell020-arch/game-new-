// Sons sintetizados na hora (Web Audio): nenhum arquivo de áudio de terceiros.
// Tiro = estalo + "corpo" de ruído + pancada grave + eco (reverb gerado).
// Compressor no final deixa o som encorpado sem estourar.

import type { Surface } from '../world/surfaces';

type Ctx = AudioContext;

/** timbre do tiro (cada tipo de arma soa diferente) */
export type ShotSound = 'rifle' | 'smg' | 'shotgun' | 'shotgun-auto' | 'sniper' | 'mg' | 'pistol' | 'heavy-pistol' | 'suppressed';

export class Sfx {
  private ctx?: Ctx;
  private master!: GainNode;
  private reverb!: ConvolverNode;
  private wet!: GainNode;
  private noise!: AudioBuffer;
  volume = 0.55;

  /** Precisa ser chamado a partir de um clique/tecla (regra dos navegadores). */
  unlock() {
    try {
      if (!this.ctx) this.init();
      void this.ctx!.resume();
    } catch { /* sem áudio */ }
  }

  private init() {
    const ctx = (this.ctx = new AudioContext());
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.15;
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    this.master.connect(comp).connect(ctx.destination);
    // eco: resposta de impulso de ruído com decaimento (galpão/pátio)
    const len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < ctx.sampleRate * 0.012 ? 0 : 1);
    }
    this.reverb = ctx.createConvolver(); this.reverb.buffer = ir;
    this.wet = ctx.createGain(); this.wet.gain.value = 0.32;
    this.reverb.connect(this.wet).connect(this.master);
    const nl = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, nl, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
  }

  private get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** ruído filtrado com envelope */
  private burst(t: number, dur: number, type: BiquadFilterType, freq: number, q: number, gain: number, send = 0.5, out?: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g);
    g.connect(out ?? this.master);
    if (send > 0) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(this.reverb); }
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  private tone(t: number, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine', send = 0.2, out?: AudioNode) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g); g.connect(out ?? this.master);
    if (send > 0) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(this.reverb); }
    o.start(t); o.stop(t + dur + 0.05);
  }

  private distGain(dist: number) {
    const ctx = this.ctx!;
    const g = ctx.createGain(); g.gain.value = 1 / (1 + dist * 0.09); g.connect(this.master);
    return g;
  }

  /** tiro; dist > 0 = tiro de outra pessoa (mais baixo e atrasado pela distância) */
  shot(id: ShotSound, dist = 0) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime + Math.min(0.2, dist / 340), r = 0.94 + Math.random() * 0.12;
    const out = dist > 0 ? this.distGain(dist * 0.6) : undefined;
    switch (id) {
      case 'rifle': case 'mg':
        this.burst(t, 0.012, 'highpass', 3500, 0.7, 1.4, 0.2, out);         // estalo
        this.burst(t, id === 'mg' ? 0.26 : 0.22, 'lowpass', (id === 'mg' ? 2200 : 2600) * r, 0.8, 1.1, 0.9, out); // corpo
        this.tone(t, (id === 'mg' ? 130 : 150) * r, 42, 0.16, 1.25, 'sine', 0.4, out); // pancada
        break;
      case 'smg':
        this.burst(t, 0.01, 'highpass', 4200, 0.7, 1.1, 0.2, out);
        this.burst(t, 0.13, 'lowpass', 3400 * r, 0.8, 0.85, 0.7, out);
        this.tone(t, 210 * r, 70, 0.08, 0.8, 'sine', 0.3, out);
        break;
      case 'shotgun': case 'shotgun-auto':
        this.burst(t, 0.016, 'highpass', 2500, 0.7, 1.4, 0.2, out);
        this.burst(t, 0.42, 'lowpass', 1500 * r, 0.9, 1.5, 1.2, out);
        this.tone(t, 110 * r, 32, 0.3, 1.6, 'sine', 0.6, out);
        if (id === 'shotgun') {
          this.burst(t + 0.45, 0.06, 'bandpass', 1800, 4, 0.35, 0.1, out);  // bombeada
          this.burst(t + 0.6, 0.05, 'bandpass', 1300, 4, 0.4, 0.1, out);
        }
        break;
      case 'sniper':
        this.burst(t, 0.02, 'highpass', 3000, 0.7, 1.6, 0.3, out);
        this.burst(t, 0.6, 'lowpass', 1800 * r, 0.8, 1.6, 1.6, out);
        this.tone(t, 95 * r, 26, 0.5, 2, 'sine', 0.8, out);
        this.burst(t + 0.7, 0.05, 'bandpass', 2000, 4, 0.3, 0.05, out);   // ferrolho
        this.burst(t + 0.85, 0.05, 'bandpass', 1500, 4, 0.35, 0.05, out);
        break;
      case 'suppressed':
        this.burst(t, 0.06, 'bandpass', 900 * r, 1.2, 0.7, 0.15, out);
        this.burst(t, 0.02, 'highpass', 5000, 0.7, 0.25, 0, out);
        this.tone(t, 160 * r, 60, 0.06, 0.4, 'sine', 0.1, out);
        break;
      default: // pistolas
        this.burst(t, 0.01, 'highpass', 4200, 0.7, 1.1, 0.2, out);
        this.burst(t, id === 'heavy-pistol' ? 0.26 : 0.14, 'lowpass', (id === 'heavy-pistol' ? 2400 : 3800) * r, 0.8, id === 'heavy-pistol' ? 1.2 : 0.8, 0.8, out);
        this.tone(t, (id === 'heavy-pistol' ? 120 : 190) * r, 50, id === 'heavy-pistol' ? 0.2 : 0.09, id === 'heavy-pistol' ? 1.4 : 0.8, 'sine', 0.3, out);
    }
  }

  /** granada: tirar o pino (clique metálico + mola) */
  pin() {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.03, 'bandpass', 3200, 6, 0.35, 0.05);
    this.tone(t + 0.02, 2600, 1800, 0.08, 0.08, 'triangle', 0.05);
  }

  /** granada: lançamento (vento da mão) */
  toss() { if (this.ready) this.burst(this.ctx!.currentTime, 0.18, 'bandpass', 700, 1.2, 0.25, 0.05); }

  /** granada quicando no chão */
  clink(dist: number, strength: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime + Math.min(0.2, dist / 340), out = this.distGain(dist);
    const k = Math.min(1, strength / 8);
    this.tone(t, 1900 + Math.random() * 600, 1300, 0.07, 0.25 * k, 'triangle', 0.2, out);
    this.burst(t, 0.03, 'bandpass', 2600, 3, 0.25 * k, 0.1, out);
  }

  /** granada de luz: estouro seco; perto = zumbido no ouvido */
  flashbang(dist: number, ring: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime + Math.min(0.2, dist / 340), out = this.distGain(dist * 0.4);
    this.burst(t, 0.04, 'highpass', 2000, 0.7, 1.6, 0.4, out);
    this.burst(t, 0.5, 'lowpass', 1400, 0.8, 1.1, 1.2, out);
    if (ring > 0.05) this.tone(t + 0.05, 3400, 3300, 1 + ring * 3, 0.12 * ring, 'sine', 0);
  }

  /** granada de fumaça: chiado longo */
  smokePop(dist: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime, out = this.distGain(dist);
    this.burst(t, 0.06, 'bandpass', 1200, 2, 0.4, 0.1, out);
    this.burst(t + 0.05, 3.5, 'highpass', 2600, 0.5, 0.35, 0.3, out);
  }

  /** acertou um inimigo: estalo seco curto; no abate, mais grave e longo */
  hitMarker(kill: boolean, head: boolean) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(t, head ? 2400 : 1700, head ? 2100 : 1500, 0.05, 0.25, 'square', 0);
    if (kill) { this.tone(t + 0.05, 900, 500, 0.22, 0.35, 'triangle', 0.2); this.burst(t + 0.05, 0.12, 'bandpass', 600, 2, 0.3, 0.2); }
  }

  /** levou tiro: pancada abafada */
  hurt() {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(t, 140, 60, 0.18, 0.9, 'sine', 0);
    this.burst(t, 0.08, 'lowpass', 500, 0.7, 0.6, 0);
  }

  /** bala passando perto da cabeça */
  whiz(dist: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.09, 'bandpass', 2600 + Math.random() * 1500, 6, 0.5 / (1 + dist), 0);
  }

  impact(surface: Surface, dist: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime + Math.min(0.25, dist / 340), out = this.distGain(dist);
    switch (surface) {
      case 'metal':
        this.tone(t, 2200 + Math.random() * 1600, 1400, 0.22, 0.25, 'sine', 0.3, out);
        this.tone(t, 3400 + Math.random() * 1200, 2600, 0.12, 0.15, 'triangle', 0.2, out);
        this.burst(t, 0.03, 'highpass', 3000, 0.7, 0.4, 0.1, out);
        break;
      case 'wood':
        this.burst(t, 0.07, 'bandpass', 700, 1.5, 0.7, 0.2, out);
        this.tone(t, 220, 120, 0.06, 0.3, 'sine', 0.1, out);
        break;
      case 'glass':
        this.burst(t, 0.5, 'highpass', 3500, 0.8, 0.5, 0.4, out);
        for (let i = 0; i < 6; i++) this.tone(t + Math.random() * 0.35, 4000 + Math.random() * 4000, 3000, 0.12, 0.08, 'sine', 0.3, out);
        break;
      case 'sand':
        this.burst(t, 0.08, 'lowpass', 700, 0.7, 0.5, 0.05, out);
        break;
      default:
        this.burst(t, 0.06, 'bandpass', 1400, 1.2, 0.55, 0.2, out);
        this.burst(t, 0.02, 'highpass', 4000, 0.7, 0.25, 0, out);
    }
  }

  /** madeira quebrando / barril tombando */
  breakSound(kind: 'wood' | 'barrel', dist: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime, out = this.distGain(dist);
    if (kind === 'wood') {
      for (let i = 0; i < 4; i++) this.burst(t + i * 0.03, 0.12, 'bandpass', 500 + Math.random() * 600, 1.2, 0.8, 0.4, out);
      this.tone(t, 160, 60, 0.2, 0.6, 'sine', 0.3, out);
    } else {
      this.tone(t + 0.4, 420, 260, 0.6, 0.35, 'triangle', 0.5, out);
      this.tone(t + 0.4, 95, 50, 0.3, 0.8, 'sine', 0.4, out);
      this.burst(t + 0.4, 0.2, 'lowpass', 900, 0.8, 0.6, 0.4, out);
    }
  }

  /** explosão: estalo, estrondo grave longo e eco */
  explosion(dist: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime + Math.min(0.3, dist / 340), out = this.distGain(dist * 0.5);
    this.burst(t, 0.05, 'highpass', 1800, 0.7, 1.2, 0.3, out);
    this.burst(t, 1.4, 'lowpass', 700, 0.8, 1.6, 1.4, out);
    this.tone(t, 90, 28, 0.9, 2.2, 'sine', 0.8, out);
    for (let i = 0; i < 5; i++) this.burst(t + 0.1 + Math.random() * 0.6, 0.08, 'bandpass', 600 + Math.random() * 1500, 2, 0.25, 0.3, out);
  }

  shell() {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(t, 5200 + Math.random() * 1500, 4200, 0.06, 0.05, 'sine', 0.1);
    this.tone(t + 0.07, 5600 + Math.random() * 1500, 4600, 0.04, 0.03, 'sine', 0.1);
  }

  reload(stage: 'out' | 'in' | 'bolt') {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    if (stage === 'out') this.burst(t, 0.05, 'bandpass', 1600, 3, 0.35, 0.05);
    else if (stage === 'in') { this.burst(t, 0.04, 'bandpass', 900, 3, 0.5, 0.05); this.tone(t, 300, 150, 0.05, 0.3, 'sine', 0); }
    else { this.burst(t, 0.03, 'bandpass', 2400, 4, 0.4, 0.05); this.burst(t + 0.09, 0.04, 'bandpass', 1900, 4, 0.45, 0.05); }
  }

  dryFire() { if (this.ready) this.burst(this.ctx!.currentTime, 0.02, 'bandpass', 3000, 5, 0.3, 0); }
  swap() { if (this.ready) this.burst(this.ctx!.currentTime, 0.15, 'lowpass', 1200, 0.7, 0.15, 0); }
}
