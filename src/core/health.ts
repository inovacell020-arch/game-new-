// Vida com regeneração: depois de um tempo sem levar dano, recupera aos poucos.
// Usada pelo jogador e pelos bots (e, no futuro, pelo servidor do multijogador).

export class Health {
  hp: number;
  private sinceHit = Infinity;

  constructor(readonly max = 100, private regenDelay = 5, private regenRate = 12) { this.hp = max; }

  get dead() { return this.hp <= 0; }
  get fraction() { return this.hp / this.max; }

  /** Aplica dano. Retorna true se este dano matou. */
  damage(n: number): boolean {
    if (this.dead || n <= 0) return false;
    this.hp = Math.max(0, this.hp - n);
    this.sinceHit = 0;
    return this.hp === 0;
  }

  update(dt: number) {
    if (this.dead) return;
    this.sinceHit += dt;
    if (this.sinceHit >= this.regenDelay && this.hp < this.max) this.hp = Math.min(this.max, this.hp + this.regenRate * dt);
  }

  reset() { this.hp = this.max; this.sinceHit = Infinity; }
}
