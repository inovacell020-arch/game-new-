// Música do lobby, composta na hora com Web Audio (original, sem arquivo):
// clima de guerra — tambores de guerra graves, caixa militar, guitarra
// distorcida em acordes de força, metais pesados ("BRAAM") e cordas graves em
// ostinato. Ré menor com o Mi bemol frígio para dar tensão. 120 BPM.
// Toca só no lobby. O navegador só deixa som depois de um clique/tecla, então
// ela começa no primeiro gesto do jogador.

const BPM = 120;
const BEAT = 60 / BPM;
const STEP = BEAT / 4; // semicolcheia
const BAR_STEPS = 16;
const ROOT = 38; // D2 (MIDI)
/** fundamental de cada compasso num ciclo de 4 (Ré, Ré, Si bemol, Mi bemol: frígio) */
const ROOTS = [0, 0, -4, 1];
// tambores de guerra: grave (taiko) e médio
const TAIKO = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1];
const TOM = [0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
// guitarra: palhetada abafada (1), acorde aberto (2)
const GTR = [2, 0, 1, 1, 0, 1, 1, 0, 2, 0, 1, 1, 0, 1, 2, 0];
// cordas graves em ostinato (graus acima da fundamental)
const STRINGS = [0, 0, 12, 0, 0, 0, 10, 0, 0, 0, 12, 0, 8, 7, 5, 3];

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class LobbyMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private verb: ConvolverNode | null = null;
  private drive: WaveShaperNode | null = null;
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
    if (this.volume > 0 && !this.started) this.start();
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.gainFor(this.volume), this.ctx.currentTime, 0.08);
  }

  /** curva que soa linear ao ouvido; o compressor segura os picos */
  private gainFor(v: number): number { return 0.75 * v * v; }

  private start(): void {
    if (this.started || this.volume <= 0) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.started = true;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.setTargetAtTime(this.gainFor(this.volume), ctx.currentTime, 0.6);
    // compressor forte: som "na cara", alto sem estourar
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 6; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    // sala grande (galpão): impulso de ruído que decai
    this.verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 2.8), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5; }
    this.verb.buffer = ir;
    const verbGain = ctx.createGain(); verbGain.gain.value = 0.3;
    this.verb.connect(verbGain).connect(this.master);
    // distorção da guitarra (curva de saturação) + "caixa de som" (corta grave embolado e agudo chiado)
    this.drive = ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(x * 18) * 0.9; }
    this.drive.curve = curve; this.drive.oversample = '4x';
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90;
    const cab = ctx.createBiquadFilter(); cab.type = 'lowpass'; cab.frequency.value = 3200; cab.Q.value = 0.9;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 800; mid.gain.value = -4;
    const gtrOut = ctx.createGain(); gtrOut.gain.value = 0.16;
    this.drive.connect(hp).connect(mid).connect(cab).connect(gtrOut).connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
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
    // seções de 8 compassos: 0 tambores + cordas, 1 entra guitarra, 2 tudo (metais), 3 tudo + caixa em rufo
    const section = Math.floor(bar / 8) % 4;
    const root = ROOT + ROOTS[bar % 4];
    const last = bar % 8 === 7;
    // tambores de guerra sempre
    if (TAIKO[s]) this.taiko(t, s % 4 === 0 ? 1 : 0.7);
    if (TOM[s] && section > 0) this.tom(t, 0.6);
    if (SNARE[s] && section > 0) this.snare(t, 1);
    if (section === 3 && last && s >= 8) this.snare(t, 0.35 + (s - 8) * 0.08); // rufo para a virada
    if (s === 0 && bar % 8 === 0) this.crash(t);
    // cordas graves em ostinato
    this.strings(t, root + 12 + STRINGS[s], s % 4 === 0 ? 1 : 0.7);
    // guitarra distorcida
    if (section >= 1 && GTR[s] && !(last && s >= 12)) this.guitar(t, root + 12, GTR[s] === 2);
    // metais: um "BRAAM" a cada 2 compassos, mais forte na seção cheia
    if (section >= 2 && s === 0 && bar % 2 === 0) this.brass(t, root, section === 3 ? 1 : 0.8);
    // compasso final da seção: pausa dramática e uma batida enorme no último tempo
    if (last && s === 12) this.taiko(t, 1.3);
  }

  private env(t: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  private osc(type: OscillatorType, f: number, t: number, dur: number, out: AudioNode, detune = 0): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type; o.frequency.value = f; o.detune.value = detune;
    o.connect(out); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  private noiseHit(t: number, peak: number, decay: number, filter: BiquadFilterType, freq: number, q: number, verb: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
    const g = this.env(t, peak, 0.002, decay);
    src.connect(f).connect(g).connect(this.master!);
    if (verb) { const v = ctx.createGain(); v.gain.value = verb; g.connect(v).connect(this.verb!); }
    src.start(t, Math.random()); src.stop(t + decay + 0.05);
  }

  /** tambor de guerra grande: pele grave que cai de afinação + estalo do couro + sala */
  private taiko(t: number, vel: number): void {
    const ctx = this.ctx!;
    const g = this.env(t, 0.9 * vel, 0.003, 0.7);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.35);
    o.connect(g); g.connect(this.master!);
    const v = ctx.createGain(); v.gain.value = 0.5; g.connect(v).connect(this.verb!);
    o.start(t); o.stop(t + 0.8);
    this.noiseHit(t, 0.35 * vel, 0.12, 'lowpass', 900, 1, 0.4);
  }

  private tom(t: number, vel: number): void {
    const ctx = this.ctx!;
    const g = this.env(t, 0.45 * vel, 0.002, 0.35);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(95, t + 0.2);
    o.connect(g).connect(this.master!);
    const v = ctx.createGain(); v.gain.value = 0.4; g.connect(v).connect(this.verb!);
    o.start(t); o.stop(t + 0.4);
    this.noiseHit(t, 0.15 * vel, 0.06, 'bandpass', 1200, 1, 0.2);
  }

  /** caixa militar: esteira (ruído) + corpo */
  private snare(t: number, vel: number): void {
    this.noiseHit(t, 0.4 * vel, 0.16, 'bandpass', 2400, 0.8, 0.5);
    const g = this.env(t, 0.2 * vel, 0.002, 0.08);
    g.connect(this.master!);
    this.osc('triangle', 210, t, 0.1, g);
  }

  private crash(t: number): void { this.noiseHit(t, 0.22, 1.8, 'highpass', 5000, 0.5, 0.6); }

  /** cordas graves (spiccato): serras desafinadas, filtro que abre no ataque */
  private strings(t: number, note: number, vel: number): void {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 1.5;
    f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(500, t + STEP * 1.5);
    const g = this.env(t, 0.07 * vel, 0.01, STEP * 1.4);
    f.connect(g); g.connect(this.master!);
    const v = ctx.createGain(); v.gain.value = 0.35; g.connect(v).connect(this.verb!);
    for (const d of [-12, 0, 11]) this.osc('sawtooth', hz(note), t, STEP * 1.6, f, d);
    this.osc('sawtooth', hz(note - 12), t, STEP * 1.6, f, 4);
  }

  /** guitarra distorcida: acorde de força (fundamental, quinta, oitava); abafada = curta e mais escura */
  private guitar(t: number, note: number, open: boolean): void {
    const ctx = this.ctx!;
    const dur = open ? STEP * 3.5 : STEP * 0.8;
    const g = this.env(t, open ? 0.5 : 0.35, 0.004, dur);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = open ? 6000 : 1400;
    g.connect(tone).connect(this.drive!);
    for (const [iv, d] of [[0, -6], [7, 5], [12, -3], [0, 8]] as const) this.osc('sawtooth', hz(note + iv), t, dur, g, d);
  }

  /** metais pesados: muitas serras graves, ataque lento e filtro que rasga ("BRAAM") */
  private brass(t: number, note: number, vel: number): void {
    const ctx = this.ctx!;
    const dur = BEAT * 3.2;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(1800, t + 0.25); f.frequency.exponentialRampToValueAtTime(400, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16 * vel, t + 0.12);
    g.gain.setValueAtTime(0.16 * vel, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    // um pouco de saturação deixa áspero, como metal soprado forte
    const sat = ctx.createWaveShaper();
    const c = new Float32Array(512); for (let i = 0; i < 512; i++) { const x = i / 255.5 - 1; c[i] = Math.tanh(x * 3); }
    sat.curve = c;
    f.connect(sat).connect(g); g.connect(this.master!);
    const v = ctx.createGain(); v.gain.value = 0.6; g.connect(v).connect(this.verb!);
    for (const [iv, d] of [[0, -10], [0, 10], [7, -6], [12, 6], [-12, 0]] as const) this.osc('sawtooth', hz(note + iv), t, dur, f, d);
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    document.removeEventListener('visibilitychange', this.onVisibility);
    clearInterval(this.timer);
    void this.ctx?.close();
  }
}
