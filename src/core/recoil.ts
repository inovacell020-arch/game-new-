// Recuo da câmera estilo "pesado": cada tiro dá um chute para cima/lado que
// volta suavemente (mola amortecida), e uma parte pequena fica (sobe a mira).
// Tremor de câmera por "trauma" (0..1) que decai; intensidade = trauma².

export class Recoil {
  /** deslocamento atual somado à mira (radianos) */
  pitch = 0;
  yaw = 0;
  private vPitch = 0;
  private vYaw = 0;
  trauma = 0;
  private t = 0;

  constructor(private stiffness = 120, private damping = 18) {}

  /** chute de um tiro: velocidade angular instantânea */
  kick(pitch: number, yaw: number, shake: number) {
    this.vPitch += pitch * 28;
    this.vYaw += yaw * 28 * (Math.random() < 0.5 ? -1 : 1);
    this.trauma = Math.min(1, this.trauma + shake);
  }

  update(dt: number) {
    // passos fixos pequenos: a mola fica estável mesmo com FPS baixo
    // (um passo grande de Euler com mola dura explode)
    const h = 1 / 240;
    let left = dt;
    while (left > 1e-9) {
      const step = Math.min(h, left); left -= step;
      this.vPitch += (-this.stiffness * this.pitch - this.damping * this.vPitch) * step;
      this.vYaw += (-this.stiffness * this.yaw - this.damping * this.vYaw) * step;
      this.pitch += this.vPitch * step;
      this.yaw += this.vYaw * step;
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.t += dt;
  }

  /** tremor (radianos) para somar à câmera neste quadro */
  shake() {
    const s = this.trauma * this.trauma * 0.012, t = this.t * 40;
    return { pitch: s * Math.sin(t * 1.3 + 1), yaw: s * Math.sin(t * 1.7 + 2), roll: s * 1.5 * Math.sin(t * 2.1) };
  }
}
