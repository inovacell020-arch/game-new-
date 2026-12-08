// Coreografia do personagem no lobby: ele "se prepara para a batalha"
// (confere a arma, troca o pente, mira, olha em volta). Só números, sem three.js:
// o preview segue a pose-alvo suavemente, então aqui bastam poses-chave.

export type Vec3 = readonly [number, number, number];

/** Onde a mão de apoio (a que não está no gatilho) vai. */
export type SupportTarget = 'guard' | 'mag' | 'pouch' | 'chest';

export interface Pose {
  /** posição e rotação da arma no espaço do corpo */
  gunPos: Vec3;
  gunRot: Vec3;
  headYaw: number;
  headPitch: number;
  /** inclinação do tronco para os lados (rad) */
  lean: number;
  /** abaixa o corpo (m), joelhos flexionados */
  crouch: number;
  support: SupportTarget;
}

export const READY: Pose = {
  gunPos: [0.04, 1.08, 0.3], gunRot: [0.08, 0.5, 0.22], headYaw: 0.15, headPitch: 0.02, lean: 0, crouch: 0, support: 'guard',
};

export type Action = 'aim' | 'inspect' | 'reload' | 'scan' | 'ready-up';

interface Key { at: number; pose: Partial<Pose> }
interface Timeline { duration: number; keys: Key[] }

/** Cada ação é uma lista de poses-chave no tempo (segundos). A última volta para READY. */
export const ACTIONS: Record<Action, Timeline> = {
  // leva a arma ao ombro, segura a mira e abaixa
  aim: { duration: 3.2, keys: [
    { at: 0, pose: { gunPos: [0.02, 1.38, 0.26], gunRot: [0, 0.22, 0.02], headYaw: 0.32, headPitch: 0.1, crouch: 0.03 } },
    { at: 2.4, pose: {} },
  ] },
  // gira a arma de lado e olha para ela
  inspect: { duration: 3.6, keys: [
    { at: 0, pose: { gunPos: [0.06, 1.2, 0.34], gunRot: [0.15, 0.1, 1.05], headYaw: 0.25, headPitch: 0.35 } },
    { at: 1.6, pose: { gunPos: [0.06, 1.22, 0.34], gunRot: [-0.2, 0.15, -0.5], headYaw: 0.2, headPitch: 0.3 } },
    { at: 2.8, pose: {} },
  ] },
  // inclina a arma, tira o pente, pega outro na cintura, encaixa e puxa
  reload: { duration: 4.2, keys: [
    { at: 0, pose: { gunPos: [0.06, 1.12, 0.3], gunRot: [0.35, 0.35, 0.55], headPitch: 0.3, headYaw: 0.2, support: 'mag' } },
    { at: 0.9, pose: { support: 'pouch', headPitch: 0.25 } },
    { at: 1.8, pose: { support: 'mag', headPitch: 0.3 } },
    { at: 2.6, pose: { gunRot: [0.2, 0.45, 0.3], support: 'guard' } },
    { at: 3.3, pose: {} },
  ] },
  // olha para um lado e para o outro
  scan: { duration: 3.4, keys: [
    { at: 0, pose: { headYaw: -0.55, headPitch: 0, lean: -0.03 } },
    { at: 1.3, pose: { headYaw: 0.7, headPitch: -0.02, lean: 0.03 } },
    { at: 2.6, pose: {} },
  ] },
  // ajeita o colete com a mão e volta a postura de combate
  'ready-up': { duration: 2.8, keys: [
    { at: 0, pose: { gunPos: [0.02, 1.0, 0.28], gunRot: [0.3, 0.6, 0.4], support: 'chest', headPitch: 0.2 } },
    { at: 1.1, pose: { crouch: 0.04, support: 'guard', headPitch: 0 } },
    { at: 2.0, pose: {} },
  ] },
};

export const ACTION_ORDER: readonly Action[] = ['aim', 'scan', 'reload', 'inspect', 'ready-up'];

/** Pose-alvo de uma ação no instante t (degrau: o preview suaviza). */
export function poseAt(action: Action, t: number): Pose {
  const tl = ACTIONS[action];
  let pose: Partial<Pose> = {};
  for (const k of tl.keys) if (t >= k.at) pose = k.pose;
  return { ...READY, ...pose };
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

  constructor(private readonly rand: () => number = Math.random, firstWait = 1.5) { this.wait = firstWait; }

  get current(): Action | null { return this.action; }

  /** Começa uma ação agora (ex.: trocar de arma dispara 'inspect'). */
  play(a: Action): void { this.action = a; this.t = 0; this.last = a; }

  update(dt: number): Pose {
    if (this.action) {
      this.t += dt;
      if (this.t >= ACTIONS[this.action].duration) {
        this.action = null;
        this.wait = 2 + this.rand() * 3;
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
