// Sons do jogo (Web Audio).
// Tiros e explosões usam gravações reais com licença CC0 (public/sons/, ver
// CREDITOS.md); o que não tem gravação (ou se o arquivo não carregar) é
// sintetizado na hora: estalo + "corpo" de ruído + pancada grave + eco.
//
// Som no espaço (barato, sem HRTF):
//  - atraso pela velocidade do som (343 m/s);
//  - volume cai com a distância e o ar "come" os agudos (passa-baixa);
//  - longe, entra a gravação de tiro distante (estrondo que ecoa);
//  - atrás de parede (raio do ouvinte até a fonte bloqueado) fica abafado;
//  - esquerda/direita pelo lado da fonte em relação à câmera;
//  - explosão perto abafa tudo por um instante e deixa zumbido.
// Limite de vozes: sons distantes são pulados quando há muitos tocando.

import * as THREE from 'three';
import type { Surface } from '../world/surfaces';
import { SAMPLE_GAIN, SOUND_FILES, type SampleKey } from './soundBank';

type Ctx = AudioContext;

/** timbre do tiro (cada tipo de arma soa diferente) */
export type ShotSound = 'rifle' | 'smg' | 'shotgun' | 'shotgun-auto' | 'sniper' | 'mg' | 'pistol' | 'heavy-pistol' | 'suppressed';

/** cadeia de um som posicionado: tudo que entra em `in` sai filtrado e panorâmico */
interface Emitter { in: AudioNode; t: number }

const SPEED_OF_SOUND = 343;
const MAX_VOICES = 28;
const smooth = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** quanto o ar abafa: frequência de corte do passa-baixa por distância (m) */
export function airCutoff(dist: number, occluded: boolean): number {
  const f = Math.max(1100, 17000 * Math.exp(-dist / 38));
  return occluded ? Math.min(f, 650) : f;
}

/** volume pela distância (k menor = som que vai mais longe) */
export function distanceGain(dist: number, k: number, occluded: boolean): number {
  return (1 / (1 + dist * k)) * (occluded ? 0.5 : 1);
}

export class Sfx {
  private ctx?: Ctx;
  private master!: GainNode;
  private muffle!: BiquadFilterNode;
  private reverb!: ConvolverNode;
  private wet!: GainNode;
  private noise!: AudioBuffer;
  private files = new Map<string, Promise<ArrayBuffer | null>>();
  private buffers = new Map<SampleKey, AudioBuffer[]>();
  private voices = 0;
  private lastOwn?: GainNode;
  private camera?: THREE.Camera;
  private blocked?: (from: THREE.Vector3) => boolean;
  private readonly tmp = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  volume = 0.55;

  constructor(base = './sons/') {
    // baixa os arquivos já (decodificar só dá depois do primeiro clique)
    if (typeof fetch !== 'function') return;
    for (const list of Object.values(SOUND_FILES)) for (const f of list ?? []) {
      if (!this.files.has(f)) this.files.set(f, fetch(base + f).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
    }
  }

  /** ouvinte (câmera) e teste de parede entre a fonte e o ouvinte */
  listen(camera: THREE.Camera, blocked?: (from: THREE.Vector3) => boolean) { this.camera = camera; this.blocked = blocked; }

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
    comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = 0.001; comp.release.value = 0.18;
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    // abafador geral (explosão perto = ouvido tapado por um instante)
    this.muffle = ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
    this.master.connect(this.muffle).connect(comp).connect(ctx.destination);
    // eco: resposta de impulso de ruído com decaimento (galpão/pátio)
    const len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < ctx.sampleRate * 0.012 ? 0 : 1);
    }
    this.reverb = ctx.createConvolver(); this.reverb.buffer = ir;
    this.wet = ctx.createGain(); this.wet.gain.value = 0.28;
    this.reverb.connect(this.wet).connect(this.master);
    const nl = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, nl, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
    void this.decodeAll();
  }

  private async decodeAll() {
    const ctx = this.ctx!;
    await Promise.all((Object.entries(SOUND_FILES) as [SampleKey, readonly string[]][]).map(async ([key, list]) => {
      const out: AudioBuffer[] = [];
      for (const f of list) {
        const data = await this.files.get(f);
        if (!data) continue;
        try { out.push(await ctx.decodeAudioData(data.slice(0))); } catch { /* formato não suportado: fica o sintetizado */ }
      }
      if (out.length) this.buffers.set(key, out);
    }));
  }

  /** já tem gravação carregada para esse som? */
  has(key: SampleKey) { return this.buffers.has(key); }

  private get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** monta a cadeia de um som a `dist` metros (pos = de onde vem, para lado e parede) */
  private emitter(dist: number, pos: THREE.Vector3 | undefined, k: number, maxDelay = 0.35): Emitter | null {
    const ctx = this.ctx!;
    if (this.voices > MAX_VOICES && dist > 20) return null; // muita coisa tocando: some o que está longe
    const occluded = !!(pos && this.blocked && dist > 1.5 && this.blocked(pos));
    const t = ctx.currentTime + Math.min(maxDelay, dist / SPEED_OF_SOUND);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6; lp.frequency.value = airCutoff(dist, occluded);
    const g = ctx.createGain(); g.gain.value = distanceGain(dist, k, occluded);
    let last: AudioNode = lp;
    if (pos && this.camera) {
      const pan = ctx.createStereoPanner();
      this.camera.getWorldPosition(this.tmp);
      this.tmp.subVectors(pos, this.tmp);
      const len = this.tmp.length();
      this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      // nunca 100% de um lado (fica estranho no fone)
      pan.pan.value = len > 0.01 ? THREE.MathUtils.clamp(this.tmp.dot(this.right) / len, -1, 1) * 0.8 : 0;
      lp.connect(pan); last = pan;
    }
    last.connect(g).connect(this.master);
    // longe e atrás de parede: proporcionalmente mais eco que som direto
    const send = ctx.createGain(); send.gain.value = Math.min(1.4, 0.35 + dist / 50 + (occluded ? 0.4 : 0)) * g.gain.value;
    lp.connect(send).connect(this.reverb);
    this.voices++;
    setTimeout(() => { this.voices--; lp.disconnect(); }, (t - ctx.currentTime + 4) * 1000);
    return { in: lp, t };
  }

  /** toca uma gravação; devolve false se não tem (aí usa o sintetizado) */
  private play(key: SampleKey, t: number, out: AudioNode | undefined, gain: number, rate = 0.96 + Math.random() * 0.08, send = 0.35): GainNode | boolean {
    const list = this.buffers.get(key);
    if (!list) return false;
    if (gain <= 0.003) return true;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = list[(Math.random() * list.length) | 0];
    src.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = gain * (SAMPLE_GAIN[key] ?? 1);
    src.connect(g).connect(out ?? this.master);
    if (!out && send > 0) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(this.reverb); }
    src.start(t);
    return g;
  }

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
    if (!out && send > 0) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(this.reverb); }
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  private tone(t: number, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine', send = 0.2, out?: AudioNode) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g); g.connect(out ?? this.master);
    if (!out && send > 0) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(this.reverb); }
    o.start(t); o.stop(t + dur + 0.05);
  }

  /** som simples a `dist` metros (sem posição: só volume, atraso e abafado do ar) */
  private at(dist: number, pos?: THREE.Vector3, k = 0.09): Emitter | null {
    return this.emitter(dist, pos, k);
  }

  /** tiro; dist > 0 = tiro de outra pessoa (pos = de onde veio: lado e parede) */
  shot(id: ShotSound, dist = 0, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const own = dist <= 0;
    const em = own ? null : this.emitter(dist, pos, 0.045, 0.3);
    if (!own && !em) return;
    const t = em ? em.t : this.ctx!.currentTime, out = em?.in;
    const key: SampleKey = id === 'shotgun-auto' ? 'shotgun' : id;
    const heavy = id === 'sniper' || id === 'mg' || id === 'shotgun' || id === 'shotgun-auto' || id === 'heavy-pistol';
    const rate = 0.95 + Math.random() * 0.1;
    // longe: some o estalo de perto e entra o estrondo distante
    const far = own || id === 'suppressed' ? 0 : smooth(18, 85, dist);
    const g = this.play(key, t, out, 1 - far * 0.75, rate);
    if (g) {
      // rajada: o eco do tiro anterior cede lugar ao novo (senão vira um chiado só)
      if (own && g instanceof GainNode) {
        // o seu tiro: estampido cheio nos primeiros 0,16 s e a cauda ao ar livre cai
        // (mais seco e socado, sem embolar numa rajada)
        const v = g.gain.value;
        g.gain.setValueAtTime(v, t + 0.16);
        g.gain.setTargetAtTime(v * 0.3, t + 0.16, 0.12);
        const prev = this.lastOwn;
        if (prev) { prev.gain.setTargetAtTime(prev.gain.value * 0.35, t, 0.03); }
        this.lastOwn = g;
      }
      if (far > 0) this.play(heavy ? 'far-heavy' : 'far-light', t, out, far * 1.3, rate) || this.play('far-light', t, out, far * 1.3, rate);
      // o próprio tiro: pancada grave no peito (gravação de microfone não pega)
      if (own && id !== 'suppressed') { this.tone(t, (heavy ? 95 : 140) * rate, 38, heavy ? 0.22 : 0.14, heavy ? 1.1 : 0.75, 'sine', 0.15); this.burst(t, 0.03, 'lowpass', 400, 0.7, heavy ? 0.9 : 0.6, 0); }
      if (own) this.mechanics(id, t);
      return;
    }
    this.synthShot(id, t, out);
  }

  /** bombeada da escopeta / ferrolho do sniper depois do tiro */
  private mechanics(id: ShotSound, t: number) {
    if (id === 'shotgun') {
      if (!this.play('pump', t + 0.42, undefined, 0.8, 1, 0.05)) { this.burst(t + 0.45, 0.06, 'bandpass', 1800, 4, 0.35, 0.1); this.burst(t + 0.6, 0.05, 'bandpass', 1300, 4, 0.4, 0.1); }
    } else if (id === 'sniper') {
      if (!this.play('bolt', t + 0.62, undefined, 0.8, 1, 0.05)) { this.burst(t + 0.7, 0.05, 'bandpass', 2000, 4, 0.3, 0.05); this.burst(t + 0.85, 0.05, 'bandpass', 1500, 4, 0.35, 0.05); }
    }
  }

  /** tiro sintetizado (quando não há gravação) */
  private synthShot(id: ShotSound, t: number, out?: AudioNode) {
    const r = 0.94 + Math.random() * 0.12;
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
        if (id === 'shotgun' && !out) this.mechanics(id, t);
        break;
      case 'sniper':
        this.burst(t, 0.02, 'highpass', 3000, 0.7, 1.6, 0.3, out);
        this.burst(t, 0.6, 'lowpass', 1800 * r, 0.8, 1.6, 1.6, out);
        this.tone(t, 95 * r, 26, 0.5, 2, 'sine', 0.8, out);
        if (!out) this.mechanics(id, t);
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
  clink(dist: number, strength: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.at(dist, pos); if (!em) return;
    const k = Math.min(1, strength / 8);
    this.tone(em.t, 1900 + Math.random() * 600, 1300, 0.07, 0.25 * k, 'triangle', 0, em.in);
    this.burst(em.t, 0.03, 'bandpass', 2600, 3, 0.25 * k, 0, em.in);
  }

  /** granada de luz: estouro seco; perto = zumbido no ouvido */
  flashbang(dist: number, ring: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.emitter(dist, pos, 0.035); if (!em) return;
    if (!this.play('explosion', em.t, em.in, 0.55, 1.7)) {
      this.burst(em.t, 0.04, 'highpass', 2000, 0.7, 1.6, 0, em.in);
      this.burst(em.t, 0.5, 'lowpass', 1400, 0.8, 1.1, 0, em.in);
    } else this.burst(em.t, 0.05, 'highpass', 2500, 0.7, 1.4, 0, em.in); // estalo seco por cima
    if (ring > 0.05) { this.tone(em.t + 0.05, 3400, 3300, 1 + ring * 3, 0.12 * ring, 'sine', 0); this.deafen(ring, em.t); }
  }

  /** granada de fumaça: chiado longo */
  smokePop(dist: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.at(dist, pos); if (!em) return;
    this.burst(em.t, 0.06, 'bandpass', 1200, 2, 0.4, 0, em.in);
    this.burst(em.t + 0.05, 3.5, 'highpass', 2600, 0.5, 0.35, 0, em.in);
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

  /**
   * bala passando perto da cabeça (near = metros do ouvido; pos = ponto onde passou).
   * Bala de fuzil é supersônica: estalo seco (onda de choque) antes do assobio;
   * de pistola/SMG só o "fiu" que cai de tom (efeito Doppler).
   */
  whiz(near: number, pos?: THREE.Vector3, supersonic = true) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const k = 1 / (1 + near * 1.4);
    let out: AudioNode = this.master;
    if (pos && this.camera) {
      const pan = ctx.createStereoPanner();
      this.camera.getWorldPosition(this.tmp); this.tmp.subVectors(pos, this.tmp);
      this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      const len = this.tmp.length();
      pan.pan.value = len > 0.01 ? THREE.MathUtils.clamp(this.tmp.dot(this.right) / len, -1, 1) * 0.9 : 0;
      pan.connect(this.master); out = pan;
      setTimeout(() => pan.disconnect(), 1000);
    }
    if (supersonic) {
      this.burst(t, 0.006, 'highpass', 2500, 0.7, 1.1 * k, 0, out);      // estalo
      this.tone(t, 1400, 500, 0.012, 0.35 * k, 'square', 0, out);
    }
    // assobio: ruído em banda estreita descendo de tom
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 7;
    const f0 = 3800 + Math.random() * 1200;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t); g.gain.exponentialRampToValueAtTime(0.7 * k, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.18);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random(), 0.22);
  }

  impact(surface: Surface, dist: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.at(dist, pos); if (!em) return;
    const t = em.t, out = em.in;
    switch (surface) {
      case 'metal':
        this.tone(t, 2200 + Math.random() * 1600, 1400, 0.22, 0.25, 'sine', 0, out);
        this.tone(t, 3400 + Math.random() * 1200, 2600, 0.12, 0.15, 'triangle', 0, out);
        this.burst(t, 0.03, 'highpass', 3000, 0.7, 0.4, 0, out);
        break;
      case 'wood':
        this.burst(t, 0.07, 'bandpass', 700, 1.5, 0.7, 0, out);
        this.tone(t, 220, 120, 0.06, 0.3, 'sine', 0, out);
        break;
      case 'glass':
        this.burst(t, 0.5, 'highpass', 3500, 0.8, 0.5, 0, out);
        for (let i = 0; i < 6; i++) this.tone(t + Math.random() * 0.35, 4000 + Math.random() * 4000, 3000, 0.12, 0.08, 'sine', 0, out);
        break;
      case 'sand':
        this.burst(t, 0.08, 'lowpass', 700, 0.7, 0.5, 0, out);
        break;
      default: // concreto: pancada + lascas
        this.burst(t, 0.06, 'bandpass', 1400, 1.2, 0.55, 0, out);
        this.burst(t, 0.02, 'highpass', 4000, 0.7, 0.25, 0, out);
        this.burst(t + 0.02, 0.12, 'bandpass', 2600, 2, 0.12, 0, out);
    }
  }

  /** madeira quebrando / barril tombando */
  breakSound(kind: 'wood' | 'barrel', dist: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.at(dist, pos); if (!em) return;
    const t = em.t, out = em.in;
    if (kind === 'wood') {
      for (let i = 0; i < 4; i++) this.burst(t + i * 0.03, 0.12, 'bandpass', 500 + Math.random() * 600, 1.2, 0.8, 0, out);
      this.tone(t, 160, 60, 0.2, 0.6, 'sine', 0, out);
    } else {
      this.tone(t + 0.4, 420, 260, 0.6, 0.35, 'triangle', 0, out);
      this.tone(t + 0.4, 95, 50, 0.3, 0.8, 'sine', 0, out);
      this.burst(t + 0.4, 0.2, 'lowpass', 900, 0.8, 0.6, 0, out);
    }
  }

  /** explosão (granada, barril): estrondo gravado + grave no peito + destroços; perto tapa o ouvido */
  explosion(dist: number, pos?: THREE.Vector3) {
    if (!this.ready) return;
    const em = this.emitter(dist, pos, 0.025, 0.4); if (!em) return;
    const t = em.t, out = em.in;
    const far = smooth(25, 90, dist);
    if (this.play('explosion', t, out, 1 - far * 0.6, 0.92 + Math.random() * 0.12)) {
      if (far > 0) this.play('explosion-far', t, out, far * 1.2) || this.play('far-heavy', t, out, far, 0.7);
      this.play('debris', t + 0.15, out, (1 - far) * 0.6);
    } else {
      this.burst(t, 0.05, 'highpass', 1800, 0.7, 1.2, 0, out);
      this.burst(t, 1.4, 'lowpass', 700, 0.8, 1.6, 0, out);
      for (let i = 0; i < 5; i++) this.burst(t + 0.1 + Math.random() * 0.6, 0.08, 'bandpass', 600 + Math.random() * 1500, 2, 0.25, 0, out);
    }
    // grave que o microfone não pega (sente no fone/caixa)
    this.tone(t, 70, 24, 0.9, 1.6 * distanceGain(dist, 0.03, false), 'sine', 0);
    if (dist < 9) this.deafen(1 - dist / 9, t);
  }

  /** ouvido tapado: tudo fica abafado e volta aos poucos, com zumbido */
  private deafen(amount: number, t: number) {
    const f = this.muffle.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(300, 20000 * (1 - amount) ** 3), t + 0.03);
    f.exponentialRampToValueAtTime(20000, t + 0.6 + amount * 2.6);
    if (amount > 0.3) this.tone(t + 0.04, 3600, 3500, 0.8 + amount * 2.2, 0.06 * amount, 'sine', 0);
  }

  /** impacto do locutor de abates (nível 1 a 5): pancada grave + brilho metálico */
  sting(level: number) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime, k = 0.5 + level * 0.12;
    this.tone(t, 120, 38, 0.5 + level * 0.08, 0.7 * k, 'sine', 0.4);
    this.burst(t, 0.08, 'lowpass', 900, 0.7, 0.5 * k, 0.6);
    // acorde de sino (quintas) que sobe com o nível
    const base = 440 * Math.pow(2, (level - 1) / 12 * 2);
    for (const r of [1, 1.5, 2]) this.tone(t + 0.02, base * r, base * r * 0.995, 0.9 + level * 0.15, 0.06 * k, 'triangle', 0.8);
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
    if (stage === 'out') { if (!this.play('mag-out', t, undefined, 0.7, 1, 0.05)) this.burst(t, 0.05, 'bandpass', 1600, 3, 0.35, 0.05); }
    else if (stage === 'in') { if (!this.play('mag-in', t, undefined, 0.7, 1, 0.05)) { this.burst(t, 0.04, 'bandpass', 900, 3, 0.5, 0.05); this.tone(t, 300, 150, 0.05, 0.3, 'sine', 0); } }
    else if (!this.play('slide', t, undefined, 0.7, 1, 0.05)) { this.burst(t, 0.03, 'bandpass', 2400, 4, 0.4, 0.05); this.burst(t + 0.09, 0.04, 'bandpass', 1900, 4, 0.45, 0.05); }
  }

  dryFire() { if (this.ready) this.burst(this.ctx!.currentTime, 0.02, 'bandpass', 3000, 5, 0.3, 0); }
  swap() { if (this.ready) this.burst(this.ctx!.currentTime, 0.15, 'lowpass', 1200, 0.7, 0.15, 0); }
}
