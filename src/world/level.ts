import type * as THREE from 'three';
import type { Surface } from './surfaces';
import type { MapLook } from './lighting';
import { buildPorto } from './maps/porto';
import { buildVila } from './maps/vila';
import { buildUsina } from './maps/usina';
import { buildMercado } from './maps/mercado';
import { buildTelhado } from './maps/telhado';

export { boxGeo } from './kit';
export type { MapLook };

// Mapas do jogo. Cada mapa é montado por código (world/maps/*.ts) com o kit
// comum (world/kit.ts): geometria unida por material, colisores em caixas,
// pontos de bomba A/B, nascimentos por equipe e a "cor de filme" própria.

export interface Level {
  id: MapId;
  /** nome mostrado no aviso de entrada */
  name: string;
  /** subtítulo curto (hora do dia / clima) */
  mood: string;
  colliders: THREE.Box3[];
  /** Colisores que só aproximam a forma (barris, sacos de areia): sem marca de tiro */
  approxColliders: Set<THREE.Box3>;
  /** Pontos de nascimento do treino (pés) */
  spawns: THREE.Vector3[];
  /** nascimentos por equipe: a = ataque, b = defesa */
  teamSpawns: { a: THREE.Vector3[]; b: THREE.Vector3[] };
  /** pontos de plantar a bomba */
  sites: BombSite[];
  /** Limites jogáveis (dentro dos muros) */
  bounds: THREE.Box3;
  /** Objetos que os tiros podem atingir */
  shootables: THREE.Object3D[];
  materials: THREE.Material[];
  root: THREE.Group;
  /** material de cada colisor (efeito e som do impacto) */
  surfaces: Map<THREE.Box3, Surface>;
  /** objetos destrutíveis (desenhados por world/destructibles.ts) */
  props: Props;
  /** posição das lâmpadas (cones de luz); todas na mesma altura */
  lamps: THREE.Vector3[];
  /** manchas de luz no chão sem cone (luz interna) */
  pools: THREE.Vector3[];
  /** cor da luz das lâmpadas */
  lampColor: number;
  /** placas e pinturas (texto desenhado no navegador por world/signs.ts) */
  signs: SignSpec[];
  /** cor de filme e neblina do mapa */
  look: MapLook;
  /** céu e sol do mapa; null = usa o sol das configurações (Porto) */
  sky: MapSky | null;
  /** vãos/quedas (desenhados escuros no mini mapa) */
  voids?: THREE.Box3[];
}

export interface BombSite { id: 'A' | 'B'; box: THREE.Box3 }

export interface SignSpec {
  /** wall = placa vertical (rotY); floor = pintura deitada no chão */
  kind: 'wall' | 'floor';
  lines: { text: string; size: number; color: string }[];
  /** fundo; 'transparent' = só o texto (pintura) */
  bg: string;
  w: number; h: number;
  pos: [number, number, number];
  rotY: number;
  /** resolução da textura em pixels */
  px: [number, number];
  /** placa luminosa (acende à noite) */
  glow?: boolean;
}

export interface MapSky {
  /** posição do sol no céu desenhado (graus) */
  elevation: number;
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  /** brilho do céu (o céu físico é muito mais claro que a cena) */
  gain: number;
  clouds: number;
  /** luz direcional (sol ou lua): de onde vem, cor e força */
  light: { elevation: number; azimuth: number; color: number; intensity: number };
  /** estrelas no céu (noite) */
  stars?: boolean;
}

export interface Props {
  crates: THREE.Box3[];
  barrels: { box: THREE.Box3; color: number; explosive?: boolean }[];
  panes: THREE.Box3[];
  materials: { wood: THREE.MeshStandardMaterial; barrel: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial };
}

export const MAP_IDS = ['porto', 'vila-aurora', 'usina-7', 'mercado', 'telhado'] as const;
export type MapId = (typeof MAP_IDS)[number];

const BUILDERS: Record<MapId, () => Level> = {
  porto: buildPorto,
  'vila-aurora': buildVila,
  'usina-7': buildUsina,
  mercado: buildMercado,
  telhado: buildTelhado,
};

export const isMapId = (id: string | null | undefined): id is MapId => !!id && (MAP_IDS as readonly string[]).includes(id);

/** Monta o mapa pedido (padrão: Porto). */
export function buildLevel(id: string = 'porto'): Level {
  return BUILDERS[isMapId(id) ? id : 'porto']();
}
