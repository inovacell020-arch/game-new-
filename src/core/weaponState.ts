// Lógica pura da arma (sem gráficos): cadência, munição e recarga.
// Separada da parte visual para poder ser testada sem navegador.

export interface WeaponConfig {
  magSize: number;
  reserve: number;
  /** segundos entre tiros */
  fireInterval: number;
  /** segundos de recarga */
  reloadTime: number;
  /** false = semiautomática: um tiro por aperto do gatilho */
  automatic?: boolean;
}

export class WeaponState {
  ammo: number;
  reserve: number;
  trigger = false;
  private cooldown = 0;
  private reloadLeft = 0;
  private held = false;
  /** semiautomática: já atirou neste aperto */
  private spent = false;

  constructor(readonly cfg: WeaponConfig) {
    this.ammo = cfg.magSize;
    this.reserve = cfg.reserve;
  }

  get reloading() { return this.reloadLeft > 0; }
  /** 0..1 progresso da recarga atual */
  get reloadProgress() { return this.reloading ? 1 - this.reloadLeft / this.cfg.reloadTime : 0; }

  /** Volta com o pente cheio e a reserva inicial (ao reaparecer). */
  refill() {
    this.ammo = this.cfg.magSize; this.reserve = this.cfg.reserve;
    this.reloadLeft = 0; this.cooldown = 0; this.trigger = false;
  }

  /** Começa a recarga. Retorna false se não faz sentido recarregar. */
  reload(): boolean {
    if (this.reloading || this.ammo === this.cfg.magSize || this.reserve === 0) return false;
    this.reloadLeft = this.cfg.reloadTime;
    return true;
  }

  /** Avança o tempo; retorna quantos tiros saíram neste intervalo. */
  update(dt: number): number {
    if (this.reloading) {
      this.reloadLeft -= dt;
      if (this.reloadLeft > 0) return 0;
      const take = Math.min(this.cfg.magSize - this.ammo, this.reserve);
      this.ammo += take; this.reserve -= take; this.reloadLeft = 0;
      this.cooldown = 0;
      return 0;
    }
    if (!this.trigger) { this.held = false; this.spent = false; this.cooldown = Math.max(0, this.cooldown - dt); return 0; }
    if (!this.held) { this.held = true; this.cooldown = Math.max(0, this.cooldown); }
    const semi = this.cfg.automatic === false;
    if (semi && this.spent) { this.cooldown = Math.max(0, this.cooldown - dt); return 0; }
    // tiros acontecem nos instantes cooldown, cooldown+intervalo, ... dentro deste quadro:
    // a cadência não depende do FPS
    let shots = 0;
    while (this.cooldown < dt - 1e-9) {
      if (this.ammo === 0) { this.reload(); break; }
      this.ammo--; shots++;
      this.cooldown += this.cfg.fireInterval;
      if (semi) { this.spent = true; break; }
    }
    this.cooldown = Math.max(0, this.cooldown - dt);
    return shots;
  }
}
