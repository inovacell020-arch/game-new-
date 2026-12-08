import type * as THREE from 'three';
import type { BombSite } from '../world/level';
import { minimapShapes, toRadar, type ShapeKind } from './minimapShapes';

// Mini mapa redondo (radar) no canto do HUD.
// - O mapa gira com o jogador: a seta no centro sempre aponta para a frente.
// - A imagem do mapa é desenhada UMA vez (a partir dos colisores) num canvas fora da tela;
//   a cada quadro só se gira e recorta essa imagem (um drawImage), a no máximo 30 vezes por segundo.
// - Inimigo só aparece quando atira (ponto vermelho que some em ~3 s). Com supressor, não aparece.
// - Online por equipe: os aliados aparecem sempre (ponto azul com a direção).

/** pixels do mapa pré-desenhado por metro */
const PX_PER_M = 8;
/** metros do centro até a borda do radar */
const RANGE = 26;
/** inimigo visível depois do tiro (s); o último terço vai sumindo */
const PING_LIFE = 3;
const MAX_PINGS = 24;

const COLORS: Record<ShapeKind | 'floor', string> = {
  floor: 'rgba(66, 75, 84, 0.94)',
  low: '#858e98',
  wall: '#c8cfd6',
  deck: 'rgba(150, 160, 170, 0.28)',
  void: '#07090b',
};

interface Ping { key: string; x: number; z: number; t: number }
export interface MiniDot { x: number; z: number; yaw: number }

export class Minimap {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  pings: Ping[] = [];
  private size = 0;
  private dpr = 1;
  private acc = 1;
  private clock = 0;
  private sites: { id: string; x: number; z: number }[];
  /** aliados (online por equipe); quem chama preenche a cada quadro */
  allies: () => Iterable<MiniDot> = () => [];

  constructor(private bounds: THREE.Box3, colliders: readonly THREE.Box3[], sites: readonly BombSite[], voids: readonly THREE.Box3[] = []) {
    this.el = document.createElement('canvas');
    this.el.id = 'minimap';
    this.ctx = this.el.getContext('2d')!;
    this.base = this.drawBase(colliders, voids);
    this.sites = sites.map((s) => ({ id: s.id, x: (s.box.min.x + s.box.max.x) / 2, z: (s.box.min.z + s.box.max.z) / 2 }));
  }

  /** desenha o mapa todo visto de cima, uma vez */
  private drawBase(colliders: readonly THREE.Box3[], voids: readonly THREE.Box3[]) {
    const b = this.bounds;
    const w = Math.ceil((b.max.x - b.min.x) * PX_PER_M), h = Math.ceil((b.max.z - b.min.z) * PX_PER_M);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.fillStyle = COLORS.floor;
    g.fillRect(0, 0, w, h);
    g.setTransform(PX_PER_M, 0, 0, PX_PER_M, -b.min.x * PX_PER_M, -b.min.z * PX_PER_M);
    for (const r of minimapShapes(colliders, voids, b)) {
      g.fillStyle = COLORS[r.kind];
      g.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
      if (r.kind === 'deck') {
        g.strokeStyle = 'rgba(190, 200, 210, 0.55)'; g.lineWidth = 1 / PX_PER_M;
        g.strokeRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
      }
    }
    // contorno da área de jogo
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.strokeStyle = 'rgba(220, 228, 236, 0.5)'; g.lineWidth = 2;
    g.strokeRect(1, 1, w - 2, h - 2);
    return c;
  }

  /** um inimigo atirou de (x, z); key = quem (o ponto dele é atualizado, não repetido) */
  ping(key: string, x: number, z: number) {
    const p = this.pings.find((q) => q.key === key);
    if (p) { p.x = x; p.z = z; p.t = this.clock; return; }
    if (this.pings.length >= MAX_PINGS) this.pings.shift();
    this.pings.push({ key, x, z, t: this.clock });
  }

  /** px, pz = pés do jogador; yaw = da câmera */
  update(dt: number, px: number, pz: number, yaw: number) {
    this.clock += dt;
    this.acc += dt;
    if (this.acc < 1 / 30) return;
    this.acc = 0;
    this.pings = this.pings.filter((p) => this.clock - p.t < PING_LIFE);
    this.resize();
    this.draw(px, pz, yaw);
  }

  private resize() {
    const css = this.el.clientWidth || 176;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (css === this.size && dpr === this.dpr) return;
    this.size = css; this.dpr = dpr;
    this.el.width = this.el.height = Math.round(css * dpr);
  }

  private draw(px: number, pz: number, yaw: number) {
    const g = this.ctx, S = this.size, R = S / 2, k = R / RANGE;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath(); g.arc(R, R, R - 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = 'rgba(6, 8, 10, 0.78)';
    g.fillRect(0, 0, S, S);
    // mapa girado: mundo (x, z) -> radar (ver toRadar)
    const c = Math.cos(yaw) * k, s = Math.sin(yaw) * k;
    g.transform(c, s, -s, c, R - (c * px - s * pz), R - (s * px + c * pz));
    const b = this.bounds;
    g.drawImage(this.base, b.min.x, b.min.z, b.max.x - b.min.x, b.max.z - b.min.z);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // pontos de bomba (letra sempre em pé)
    g.font = `700 ${Math.round(S * 0.085)}px 'Chakra Petch', system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const st of this.sites) {
      const [x, y] = toRadar(st.x - px, st.z - pz, yaw, k);
      if (Math.hypot(x, y) > R - 12) continue; // longe: a letra não fica presa na borda (confunde com o N)
      g.fillStyle = 'rgba(242, 178, 51, 0.9)';
      g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 3;
      g.strokeText(st.id, R + x, R + y); g.fillText(st.id, R + x, R + y);
    }

    // aliados
    for (const a of this.allies()) {
      const [x, y] = this.clampEdge(toRadar(a.x - px, a.z - pz, yaw, k), R - 5);
      this.arrow(R + x, R + y, yaw - a.yaw, 4.5, '#58a8ff');
    }

    // inimigos que atiraram
    for (const p of this.pings) {
      const age = this.clock - p.t;
      const alpha = age < PING_LIFE * 0.66 ? 1 : 1 - (age - PING_LIFE * 0.66) / (PING_LIFE * 0.34);
      const raw = toRadar(p.x - px, p.z - pz, yaw, k);
      const out = Math.hypot(raw[0], raw[1]) > R - 6;
      const [x, y] = this.clampEdge(raw, R - 6);
      g.globalAlpha = Math.max(0, alpha);
      // onda no momento do tiro
      if (age < 0.5) {
        g.strokeStyle = '#ff4a3a'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(R + x, R + y, 4 + age * 18, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = '#ff3b2f'; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 1.2;
      g.beginPath(); g.arc(R + x, R + y, out ? 3 : 4.2, 0, Math.PI * 2); g.fill(); g.stroke();
      g.globalAlpha = 1;
    }
    g.restore();

    // você: seta branca no centro, apontando para cima
    this.arrow(R, R, 0, 6, '#ffffff');
    // anel e "N" (norte = -z do mundo) girando na borda
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(R, R, R - 1, 0, Math.PI * 2); g.stroke();
    const [nx, ny] = toRadar(0, -1, yaw, 1);
    g.font = `700 ${Math.round(S * 0.07)}px 'Chakra Petch', system-ui, sans-serif`;
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillText('N', R + nx * (R - 9), R + ny * (R - 9));
  }

  /** seta (triângulo) em (x, y); rot em radianos (0 = para cima) */
  private arrow(x: number, y: number, rot: number, r: number, color: string) {
    const g = this.ctx;
    g.save();
    g.translate(x, y); g.rotate(rot);
    g.beginPath(); g.moveTo(0, -r * 1.25); g.lineTo(r, r); g.lineTo(0, r * 0.45); g.lineTo(-r, r); g.closePath();
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.lineWidth = 1.2;
    g.fill(); g.stroke();
    g.restore();
  }

  private clampEdge(p: [number, number], max: number): [number, number] {
    const d = Math.hypot(p[0], p[1]);
    return d > max ? [p[0] * max / d, p[1] * max / d] : p;
  }
}
