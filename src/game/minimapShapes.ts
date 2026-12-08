import type * as THREE from 'three';

// O que o mini mapa desenha, tirado dos colisores do mapa (sem WebGL: dá para testar).
// Visto de cima, só o que importa para quem está no chão:
//  - piso (caixa baixa, até 0,35 m) não é desenhado: o fundo já é o piso;
//  - cobertura baixa (até a cintura/peito) fica cinza médio;
//  - parede (acima da cabeça de quem pula) fica clara;
//  - plataforma alta (passarela, deque, laje) fica com contorno, para não esconder o que está embaixo;
//  - vão (queda) fica escuro.

export type ShapeKind = 'low' | 'wall' | 'deck' | 'void';

export interface MiniRect {
  kind: ShapeKind;
  x0: number; z0: number; x1: number; z1: number;
  /** altura do topo (ordena: o mais alto por cima) */
  top: number;
}

/** acima disso o colisor começa no alto (passarela, laje, telhado): não bloqueia o chão */
const OVERHEAD = 1.5;
/** abaixo disso é chão */
const FLOOR = 0.35;
/** cobertura baixa: dá para atirar por cima */
const LOW = 1.4;
/** fiapos (postes, grades finas) somem no mini mapa */
const MIN_SIDE = 0.12;

export function minimapShapes(colliders: readonly THREE.Box3[], voids: readonly THREE.Box3[] = [], bounds?: THREE.Box3): MiniRect[] {
  const out: MiniRect[] = [];
  const voidSet = new Set(voids);
  for (const b of colliders) {
    if (voidSet.has(b)) continue;
    if (b.isEmpty()) continue;
    if (b.max.x - b.min.x < MIN_SIDE && b.max.z - b.min.z < MIN_SIDE) continue;
    // muro externo grosso fora da área de jogo: o fundo já mostra o limite
    if (bounds && (b.max.x <= bounds.min.x || b.min.x >= bounds.max.x || b.max.z <= bounds.min.z || b.min.z >= bounds.max.z)) continue;
    let kind: ShapeKind;
    if (b.max.y <= FLOOR) continue;
    else if (b.min.y >= OVERHEAD) {
      // laje ou telhado muito acima (teto de sala): some, senão cobre o interior
      if (b.min.y > 4.5) continue;
      kind = 'deck';
    } else kind = b.max.y <= LOW ? 'low' : 'wall';
    out.push({ kind, x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, top: b.max.y });
  }
  for (const v of voids) out.push({ kind: 'void', x0: v.min.x, z0: v.min.z, x1: v.max.x, z1: v.max.z, top: -1 });
  // vãos primeiro, depois do mais baixo ao mais alto
  const order: Record<ShapeKind, number> = { void: 0, deck: 1, low: 2, wall: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.top - b.top);
}

/**
 * Converte um ponto do mundo para a tela do radar (centro = jogador, frente = para cima).
 * yaw é o mesmo da câmera (frente = -sin(yaw), -cos(yaw) no chão).
 */
export function toRadar(dx: number, dz: number, yaw: number, scale: number): [number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [(dx * c - dz * s) * scale, (dx * s + dz * c) * scale];
}
