// Mapas no servidor: só as caixas de colisão (sem texturas na tela).
// Objetos que quebram (caixas de madeira, barris, vidros) ficam de fora: no
// navegador de cada um eles podem já ter quebrado, então não seguram tiro aqui.

import * as THREE from 'three';
import { PhysicsWorld } from '../src/core/physics';
import { buildLevel } from '../src/world/level';

export interface ServerMap {
  id: string;
  /** paredes, contêineres e prédios */
  solid: THREE.Box3[];
  spawns: THREE.Vector3[];
  bounds: THREE.Box3;
  /** raio contra as paredes */
  walls: PhysicsWorld;
}

const cache = new Map<string, ServerMap>();

/** Monta o mapa uma vez e guarda. Mapa sem versão de servidor devolve null. */
export function loadMap(id: string): ServerMap | null {
  const hit = cache.get(id);
  if (hit) return hit;
  let level: ReturnType<typeof buildLevel>;
  if (id === 'porto') level = buildLevel();
  else return null; // novos mapas: acrescente aqui o buildLevel de cada um
  const breakable = new Set<THREE.Box3>([...level.props.crates, ...level.props.barrels.map((b) => b.box), ...level.props.panes]);
  const solid = level.colliders.filter((b) => !breakable.has(b));
  // libera a memória das texturas e malhas (o servidor não desenha nada)
  level.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
  for (const m of [...level.materials, ...Object.values(level.props.materials)]) m.dispose();
  const map: ServerMap = { id, solid, spawns: level.spawns.map((s) => s.clone()), bounds: level.bounds.clone(), walls: new PhysicsWorld(solid, level.spawns[0]) };
  cache.set(id, map);
  return map;
}
