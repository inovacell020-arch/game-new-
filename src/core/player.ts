// Constantes de movimento do jogador (metros e segundos).
export const PLAYER = {
  radius: 0.35,
  stand: 1.75,
  crouch: 1.15,
  eye: 0.12,
  walk: 4.6,
  run: 7.0,
  crouchSpeed: 2.3,
  jump: 6.3,
  gravity: 18,
  step: 0.45,
} as const;

export interface PlayerInput {
  /** -1..1 (W/S) */
  forward: number;
  /** -1..1 (A/D) */
  right: number;
  jump: boolean;
  crouch: boolean;
  sprint: boolean;
  /** rotação horizontal em radianos; 0 olha para -Z */
  yaw: number;
  /** multiplica a velocidade (arma pesada anda mais devagar); padrão 1 */
  speedMult?: number;
}
