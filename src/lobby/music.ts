// Música do lobby, composta na hora com Web Audio (original, sem arquivo):
// clima de menu de shooter tático — tom menor, pad escuro que "respira" com o
// bumbo, baixo pulsando, bateria seca com eco e um arpejo metálico ao fundo.
// Toca só no lobby. O navegador só deixa som depois de um clique/tecla, então
// ela começa no primeiro gesto do jogador.

const BPM = 96;
const BEAT = 60 / BPM;
const STEP = BEAT / 4; // semicolcheia
const BAR_STEPS = 16;
// Ré menor: i – VI – III – VII (Dm, Bb, F, C), dois compassos cada
const ROOT = 38; // D2 (MIDI)
const PROGRESSION: { root: number; chord: number[] }[] = [
  { root: 0, chord: [0, 3, 7, 10] }, // Dm7
  { root: -4, chord: [0, 4, 7, 11] }, // Bbmaj7
  { root: 3, chord: [0, 4, 7, 9] }, // F6
  { root: -2, chord: [0, 4, 7, 14] }, // Cadd9
];
const KICK = [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1];
const BASS = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0];
const ARP = [0, 2, 1, 3, 2, 1, 0, 2];

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class LobbyMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private padBus: GainNode | null = null;
  private verb: ConvolverNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer = 0;
  private nextTime = 0;
  private step = 0;
  private volume: number;
  private started = false;
  private readonly unlock = () => this.start();
  private readonly onVisibility = () => {
    if (!this.ctx) return;
    if (document.hidden) void this.ctx.suspend(); else void this.ctx.resume();
  };

  /** volume de 0 a 1 */
  constructor(volume: number) {
    this.volume = volume;
    window.addEventListener('pointerdown', this.unlock, { once: true });
    window.addEventListener('keydown', this.unlock, { once: true });
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.volume > 0 && !this.started && navigator.userActivation?.hasBeenActive !== false) this.start();
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.gainFor(this.volume), this.ctx.currentTime, 0.08);
  }

  /** curva de volume que soa linear ao ouvido; teto baixo para não estourar */
  private gainFor(v: number): number { return 0.32 * v * v; }

  private start(): void {
    if (this.started || this.volume <= 0) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.started = true;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.setTargetAtTime(this.gainFor(this.volume), ctx.currentTime, 1.2); // entra devagar
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);
    // eco/reverb de sala de concreto: impulso de ruído que decai
    this.verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 2.2), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
    this.verb.buffer = ir;
    const verbGain = ctx.createGain(); verbGain.gain.value = 0.35;
    this.verb.connect(verbGain).connect(this.master);
    this.padBus = ctx.createGain();
    this.padBus.connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = this.noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.nextTime = ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  private schedule(): void {
    const ctx = this.ctx!;
    while (this.nextTime < ctx.currentTime + 0.15) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += STEP;
      this.step++;
    }
  }

  private playStep(n: number, t: number): void {
    const s = n % BAR_STEPS, bar = Math.floor(n / BAR_STEPS);
    const section = Math.floor(bar / 8) % 4; // 0 intro, 1-2 completo, 3 só pad e arpejo (respiro)
    const ch = PROGRESSION[Math.floor(bar / 2) % PROGRESSION.length];
    const root = ROOT + ch.root;
    if (s === 0 && bar % 2 === 0) this.pad(t, root, ch.chord, BEAT * 8);
    if (section !== 3) {
      if (KICK[s] && section > 0) this.kick(t);
      if (SNARE[s] && section > 0 && !(s === 15 && bar % 4 !== 3)) this.snare(t, s === 15 ? 0.35 : 1);
      if (s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.5 : 0.25);
      if (BASS[s] && (section > 0 || bar % 2 === 1)) this.bass(t, root + (s === 14 && bar % 2 === 1 ? 7 : 0));
    }
    if (s % 2 === 0 && section !== 0) this.arp(t, root + 24 + ch.chord[ARP[(s / 2) % ARP.length]]);
    // abaixa o pad quando o bumbo bate (efeito de "bombeamento")
    if (KICK[s] && section > 0 && section !== 3 && this.padBus) {
      const g = this.padBus.gain;
      g.setValueAtTime(0.45, t); g.linearRampToValueAtTime(1, t + BEAT * 0.6);
    }
  }

  private env(t: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  private osc(type: OscillatorType, f: number, t: number, dur: number, out: AudioNode, detune = 0): void {
    const o = this.ctx!.createOscillator();
    o.type = type; o.frequency.value = f; o.detune.value = detune;
    o.connect(out); o.start(t); o.stop(t + dur + 0.05);
  }

  private pad(t: number, root: number, chord: number[], dur: number): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 1.2);
    g.gain.setValueAtTime(0.05, t + dur - 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.4);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 2;
    lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1400, t + dur / 2); lp.frequency.linearRampToValueAtTime(600, t + dur);
    g.connect(lp); lp.connect(this.padBus!); lp.connect(this.verb!);
    for (const iv of chord) for (const d of [-9, 9]) this.osc('sawtooth', hz(root + 12 + iv), t, dur + 0.4, g, d);
  }

  private bass(t: number, note: number): void {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 6;
    lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(160, t + STEP * 1.6);
    const g = this.env(t, 0.22, 0.005, STEP * 1.6);
    lp.connect(g).connect(this.master!);
    this.osc('sawtooth', hz(note), t, STEP * 1.8, lp);
    this.osc('square', hz(note - 12), t, STEP * 1.8, lp);
  }

  private kick(t: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(), g = this.env(t, 0.9, 0.002, 0.32);
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(g).connect(this.master!); o.start(t); o.stop(t + 0.4);
  }

  private noiseHit(t: number, peak: number, decay: number, filter: BiquadFilterType, freq: number, toVerb: boolean): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq;
    const g = this.env(t, peak, 0.002, decay);
    src.connect(f).connect(g).connect(this.master!);
    if (toVerb) g.connect(this.verb!);
    src.start(t); src.stop(t + decay + 0.05);
  }

  private snare(t: number, vel: number): void {
    this.noiseHit(t, 0.35 * vel, 0.18, 'bandpass', 1800, true);
    const g = this.env(t, 0.18 * vel, 0.002, 0.08);
    g.connect(this.master!);
    this.osc('triangle', 190, t, 0.1, g);
  }

  private hat(t: number, vel: number): void { this.noiseHit(t, 0.06 * vel, 0.035, 'highpass', 8000, false); }

  private arp(t: number, note: number): void {
    const g = this.env(t, 0.035, 0.004, STEP * 2.5);
    const hp = this.ctx!.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 500;
    g.connect(hp); hp.connect(this.master!); hp.connect(this.verb!);
    this.osc('square', hz(note), t, STEP * 2.6, g);
    this.osc('triangle', hz(note + 12), t, STEP * 2.6, g, 4);
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    document.removeEventListener('visibilitychange', this.onVisibility);
    clearInterval(this.timer);
    void this.ctx?.close();
  }
}
