// Coreografia do personagem no lobby: ele "se prepara para a batalha"
// (puxa o ferrolho, confere a arma, troca o pente, mira, olha para trás,
// se aquece). Só números, sem three.js: o preview persegue a pose-alvo com
// molas (Spring), que dão peso, um pouco de passagem do ponto e assentamento.

export type Vec3 = readonly [number, number, number];

/** Onde a mão de apoio (a que não está no gatilho) vai. */
export type SupportTarget = 'guard' | 'mag' | 'pouch' | 'chest' | 'charge';

export interface Pose {
  /** posição e rotação da arma no espaço do tronco */
  gunPos: Vec3;
  gunRot: Vec3;
  headYaw: number;
  headPitch: number;
  /** inclinação do tronco para os lados (rad) */
  lean: number;
  /** giro do tronco sobre o quadril (rad) */
  twist: number;
  /** tronco para a frente (rad) */
  pitch: number;
  /** abaixa o quadril (m): os joelhos dobram (IK das pernas) */
  crouch: number;
  /** passa o peso para um pé (m, no eixo x) */
  hipShift: number;
  support: SupportTarget;
}

/** Postura de combate parada: arma baixa e pronta, joelhos soltos, corpo um pouco à frente. */
export const READY: Pose = {
  gunPos: [0.04, 1.08, 0.3], gunRot: [0.12, 0.5, 0.22], headYaw: 0.18, headPitch: 0.04,
  lean: 0, twist: 0.12, pitch: 0.05, crouch: 0.035, hipShift: 0, support: 'guard',
};

export type Action = 'aim' | 'inspect' | 'reload' | 'scan' | 'ready-up' | 'rack' | 'check-six' | 'warm-up';

interface Key { at: number; pose: Partial<Pose> }
interface Timeline { duration: number; keys: Key[] }

/**
 * Cada ação é uma lista de poses-chave no tempo (segundos). Entre uma chave e a
 * seguinte a pose-alvo anda com suavização (entra e sai devagar); a mola do
 * preview ainda adiciona peso. A última chave ({}) volta para READY.
 */
export const ACTIONS: Record<Action, Timeline> = {
  // prepara (abaixa um pouco), sobe a arma ao ombro firme, segura a mira e abaixa
  aim: { duration: 3.4, keys: [
    { at: 0, pose: { gunPos: [0.04, 1.02, 0.28], gunRot: [0.2, 0.5, 0.25], crouch: 0.05 } },
    { at: 0.25, pose: { gunPos: [0.02, 1.38, 0.26], gunRot: [0, 0.2, 0.02], headYaw: 0.3, headPitch: 0.1, crouch: 0.07, twist: 0.3, pitch: 0.1, hipShift: 0.02 } },
    { at: 1.4, pose: { gunPos: [0.01, 1.38, 0.28], gunRot: [0.01, 0.12, 0.02], headYaw: 0.24, headPitch: 0.1, crouch: 0.07, twist: 0.36, pitch: 0.1, hipShift: 0.02 } },
    { at: 2.5, pose: {} },
  ] },
  // gira a arma de lado, olha, vira para o outro lado
  inspect: { duration: 3.8, keys: [
    { at: 0, pose: { gunPos: [0.08, 1.3, 0.32], gunRot: [0.15, 0.1, 0.79], headYaw: 0.25, headPitch: 0.38, pitch: 0.1, twist: 0.05 } },
    { at: 1.5, pose: { gunPos: [0.08, 1.32, 0.32], gunRot: [-0.25, 0.3, -0.41], headYaw: 0.15, headPitch: 0.32, pitch: 0.1, twist: 0.2, hipShift: -0.02 } },
    { at: 2.7, pose: {} },
  ] },
  // inclina a arma, solta o pente, pega outro no colete, bate e puxa o ferrolho
  reload: { duration: 4.6, keys: [
    { at: 0, pose: { gunPos: [0.07, 1.22, 0.38], gunRot: [0.4, 0.35, 0.6], headPitch: 0.35, headYaw: 0.2, pitch: 0.12, support: 'mag' } },
    { at: 0.7, pose: { gunPos: [0.07, 1.24, 0.38], gunRot: [0.45, 0.35, 0.62], support: 'pouch', headPitch: 0.3, twist: 0.2 } },
    { at: 1.5, pose: { support: 'mag', gunPos: [0.07, 1.22, 0.38], gunRot: [0.4, 0.35, 0.6], headPitch: 0.36, pitch: 0.12 } },
    { at: 2.05, pose: { support: 'mag', gunPos: [0.07, 1.26, 0.38], gunRot: [0.32, 0.35, 0.55], headPitch: 0.3 } }, // tapa no pente
    { at: 2.4, pose: { support: 'charge', gunRot: [0.2, 0.45, 0.35], gunPos: [0.07, 1.24, 0.38], headPitch: 0.2 } },
    { at: 2.85, pose: { support: 'charge', gunRot: [0.24, 0.45, 0.38], gunPos: [0.07, 1.20, 0.38], headPitch: 0.2 } },
    { at: 3.3, pose: {} },
  ] },
  // olha para um lado e para o outro, o tronco acompanha um pouco
  scan: { duration: 3.6, keys: [
    { at: 0, pose: { headYaw: -0.5, headPitch: 0, twist: -0.12, lean: -0.03, hipShift: -0.03 } },
    { at: 1.3, pose: { headYaw: 0.75, headPitch: -0.02, twist: 0.3, lean: 0.03, hipShift: 0.03 } },
    { at: 2.6, pose: {} },
  ] },
  // ajeita o colete, firma os pés e volta à postura
  'ready-up': { duration: 3, keys: [
    { at: 0, pose: { gunPos: [0.02, 1.0, 0.28], gunRot: [0.3, 0.6, 0.4], support: 'chest', headPitch: 0.25, pitch: 0.12 } },
    { at: 0.6, pose: { gunPos: [0.02, 1.02, 0.28], gunRot: [0.3, 0.6, 0.4], support: 'chest', headPitch: 0.15, crouch: 0.0, pitch: 0.02 } },
    { at: 1.1, pose: { crouch: 0.09, support: 'guard', headPitch: 0, pitch: 0.1 } },
    { at: 1.6, pose: { crouch: 0.03 } },
    { at: 2.1, pose: {} },
  ] },
  // puxa o ferrolho com força (a arma dá um tranco)
  rack: { duration: 2.4, keys: [
    { at: 0, pose: { gunPos: [0.06, 1.16, 0.36], gunRot: [0.15, 0.4, 0.5], headPitch: 0.22, support: 'charge', pitch: 0.08 } },
    { at: 0.55, pose: { gunPos: [0.06, 1.12, 0.35], gunRot: [0.2, 0.42, 0.55], headPitch: 0.22, support: 'charge', pitch: 0.06 } },
    { at: 0.8, pose: { gunPos: [0.06, 1.17, 0.37], gunRot: [0.1, 0.4, 0.45], headPitch: 0.15, support: 'charge', pitch: 0.08 } },
    { at: 1.2, pose: {} },
  ] },
  // olha para trás por cima do ombro, arma baixa colada ao peito
  'check-six': { duration: 3.2, keys: [
    { at: 0, pose: { gunPos: [0.0, 1.1, 0.34], gunRot: [0.5, 0.75, 0.2], twist: -0.45, headYaw: -1.0, headPitch: 0.02, lean: -0.04, hipShift: -0.035, crouch: 0.06 } },
    { at: 1.4, pose: { gunPos: [0.0, 1.1, 0.34], gunRot: [0.5, 0.75, 0.2], twist: -0.5, headYaw: -1.1, headPitch: -0.02, lean: -0.04, hipShift: -0.035, crouch: 0.06 } },
    { at: 2.0, pose: {} },
  ] },
  // se aquece: quica nos joelhos e solta os ombros
  'warm-up': { duration: 3, keys: [
    { at: 0, pose: { crouch: 0.1, hipShift: 0.03, lean: 0.04, headPitch: -0.05 } },
    { at: 0.35, pose: { crouch: 0.0, hipShift: 0.0 } },
    { at: 0.7, pose: { crouch: 0.1, hipShift: -0.03, lean: -0.04 } },
    { at: 1.05, pose: { crouch: 0.0 } },
    { at: 1.4, pose: { crouch: 0.08, hipShift: 0.02, headYaw: 0.4, headPitch: 0.1 } },
    { at: 1.9, pose: {} },
  ] },
};

export const ACTION_ORDER: readonly Action[] = ['aim', 'scan', 'rack', 'reload', 'check-six', 'inspect', 'warm-up', 'ready-up'];

/** Entra e sai devagar (0..1 -> 0..1). */
export const easeInOut = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

const NUM_KEYS = ['headYaw', 'headPitch', 'lean', 'twist', 'pitch', 'crouch', 'hipShift'] as const;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** tempo de passagem de uma chave para a seguinte (s) */
const BLEND = 0.35;

/**
 * Pose-alvo de uma ação no instante t. Cada chave vale a partir do seu `at`;
 * nos primeiros BLEND s depois dela a pose sai suavemente da chave anterior.
 * A mão de apoio troca de alvo no início da chave (a mola dela suaviza).
 */
export function poseAt(action: Action, t: number): Pose {
  const keys = ACTIONS[action].keys;
  let i = -1;
  for (let k = 0; k < keys.length; k++) if (t >= keys[k].at) i = k;
  if (i < 0) return { ...READY };
  const to: Pose = { ...READY, ...keys[i].pose };
  const from: Pose = i > 0 ? { ...READY, ...keys[i - 1].pose } : READY;
  const gap = i + 1 < keys.length ? keys[i + 1].at - keys[i].at : Infinity;
  const u = easeInOut((t - keys[i].at) / Math.min(BLEND, gap));
  const out: Pose = { ...to, gunPos: lerp3(from.gunPos, to.gunPos, u), gunRot: lerp3(from.gunRot, to.gunRot, u) };
  for (const k of NUM_KEYS) out[k] = lerp(from[k], to[k], u);
  return out;
}

/**
 * Mola amortecida (para um número). freq em Hz; zeta < 1 passa um pouco do
 * ponto e volta (peso), 1 = chega sem passar. Estável com qualquer dt
 * (integração semi-implícita, dt quebrado em passos pequenos).
 */
export class Spring {
  v = 0;
  constructor(public x: number, public freq = 3, public zeta = 0.75) {}
  update(target: number, dt: number): number {
    const w = 2 * Math.PI * this.freq;
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      this.v += (w * w * (target - this.x) - 2 * this.zeta * w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/**
 * Escolhe ações em sequência com pausas entre elas (nunca repete a anterior).
 * `rand` vem de fora para dar para testar.
 */
export class Choreographer {
  private action: Action | null = null;
  private t = 0;
  private wait: number;
  private last: Action | null = null;

  constructor(private readonly rand: () => number = Math.random, firstWait = 1.2) { this.wait = firstWait; }

  get current(): Action | null { return this.action; }

  /** Começa uma ação agora (ex.: trocar de arma dispara 'inspect'). */
  play(a: Action): void { this.action = a; this.t = 0; this.last = a; }

  update(dt: number): Pose {
    if (this.action) {
      this.t += dt;
      if (this.t >= ACTIONS[this.action].duration) {
        this.action = null;
        this.wait = 1.2 + this.rand() * 2.3;
      }
    } else {
      this.wait -= dt;
      if (this.wait <= 0) {
        const options = ACTION_ORDER.filter((a) => a !== this.last);
        this.play(options[Math.min(options.length - 1, Math.floor(this.rand() * options.length))]);
      }
    }
    return this.action ? poseAt(this.action, this.t) : READY;
  }
}
