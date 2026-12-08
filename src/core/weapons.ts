import { CATALOG, catalogEntry, type CatalogEntry, type WeaponClass } from './catalog';

// Comportamento das armas de fogo no jogo, derivado do catálogo (o mesmo que
// o Armazém mostra): dano, cadência, pente e recarga vêm de lá; abertura,
// coice, alcance e mira vêm do tipo da arma, ajustados pelo "recuo" do catálogo.
// Sem gráficos: dá para testar e, no futuro, usar no servidor.

export type WeaponId = string;

export interface WeaponDef {
  id: WeaponId;
  name: string;
  cls: WeaponClass;
  /** 1 = principal, 2 = secundária */
  slot: 1 | 2;
  magSize: number;
  reserve: number;
  /** segundos entre tiros */
  fireInterval: number;
  reloadTime: number;
  /** segura o gatilho = rajada contínua */
  automatic: boolean;
  /** projéteis por tiro (escopeta > 1) */
  pellets: number;
  /** dano por projétil */
  damage: number;
  /** abertura do tiro em radianos (parado / andando) */
  spread: number;
  moveSpread: number;
  /** abertura mirando (botão direito); luneta: quase zero */
  aimSpread: number;
  /** recuo vertical e horizontal por tiro (radianos) */
  kickPitch: number;
  kickYaw: number;
  /** tremor de câmera por tiro (0..1) */
  shake: number;
  range: number;
  /** multiplicador de dano na cabeça */
  headMult: number;
  /** aproximação ao mirar (1 = nenhuma) */
  zoom: number;
  /** mirar mostra a luneta na tela inteira */
  scoped: boolean;
  /** tiro abafado (supressor) */
  suppressed: boolean;
  /** velocidade de andar com a arma na mão (1 = normal) */
  speed: number;
}

interface ClassTune {
  spread: number; moveSpread: number; aimSpread: number;
  /** coice base + parte que cresce com o recuo do catálogo */
  kick: [number, number]; yaw: number; shake: number;
  range: number; head: number; zoom: number; reserveMags: number;
}

const TUNE: Record<Exclude<WeaponClass, 'grenade'>, ClassTune> = {
  rifle: { spread: 0.004, moveSpread: 0.03, aimSpread: 0.0015, kick: [0.007, 0.012], yaw: 0.006, shake: 0.22, range: 200, head: 2.5, zoom: 1.25, reserveMags: 4 },
  smg: { spread: 0.007, moveSpread: 0.016, aimSpread: 0.003, kick: [0.005, 0.011], yaw: 0.006, shake: 0.14, range: 110, head: 2, zoom: 1.2, reserveMags: 4 },
  shotgun: { spread: 0.06, moveSpread: 0.08, aimSpread: 0.045, kick: [0.03, 0.035], yaw: 0.012, shake: 0.6, range: 60, head: 1.6, zoom: 1.15, reserveMags: 4 },
  // sem luneta o tiro de precisão abre muito (tem que mirar)
  sniper: { spread: 0.05, moveSpread: 0.1, aimSpread: 0.0004, kick: [0.03, 0.03], yaw: 0.01, shake: 0.5, range: 320, head: 3, zoom: 4, reserveMags: 3 },
  mg: { spread: 0.012, moveSpread: 0.05, aimSpread: 0.005, kick: [0.008, 0.01], yaw: 0.008, shake: 0.26, range: 200, head: 2.2, zoom: 1.2, reserveMags: 2 },
  pistol: { spread: 0.006, moveSpread: 0.02, aimSpread: 0.003, kick: [0.014, 0.03], yaw: 0.004, shake: 0.15, range: 120, head: 2.2, zoom: 1.15, reserveMags: 4 },
};

/** detalhes que o catálogo não diz */
const EXTRA: Record<string, Partial<WeaponDef>> = {
  shotgun: { pellets: 9 },
  'shotgun-x12': { pellets: 6, automatic: false },
  'rifle-a7': { zoom: 2, scoped: true, aimSpread: 0.0008 },
  'sniper-s08': { zoom: 3 },
  'sniper-g3a': { zoom: 3.5 },
  'smg-t9': { suppressed: true },
  'pistol-u45': { suppressed: true },
  'pistol-d50': { headMult: 3 },
};

const SEMI = new Set<WeaponClass>(['shotgun', 'sniper', 'pistol']);

export function weaponFromCatalog(e: CatalogEntry): WeaponDef {
  if (e.slot === 'grenade') throw new Error(`${e.id} é granada, não arma de fogo`);
  const t = TUNE[e.cls as Exclude<WeaponClass, 'grenade'>], s = e.stats;
  const r = s.recoil;
  return {
    id: e.id, name: e.name, cls: e.cls, slot: e.slot === 'primary' ? 1 : 2,
    magSize: s.mag, reserve: s.mag * t.reserveMags,
    fireInterval: 60 / s.fireRate, reloadTime: s.reload,
    automatic: !SEMI.has(e.cls), pellets: 1, damage: s.damage,
    spread: t.spread, moveSpread: t.moveSpread, aimSpread: t.aimSpread,
    kickPitch: t.kick[0] + t.kick[1] * r, kickYaw: t.yaw * (0.5 + r), shake: t.shake * (0.6 + r * 0.6),
    range: t.range, headMult: t.head, zoom: t.zoom, scoped: e.cls === 'sniper', suppressed: false,
    // 0.85 (bem pesada) .. 1 (pistola)
    speed: 0.85 + 0.15 * s.mobility,
    ...EXTRA[e.id],
  };
}

export const WEAPONS: Readonly<Record<WeaponId, WeaponDef>> = Object.fromEntries(
  CATALOG.filter((e) => e.slot !== 'grenade').map((e) => [e.id, weaponFromCatalog(e)]),
);

export function weaponDef(id: WeaponId): WeaponDef | undefined { return WEAPONS[id]; }

/** dano por parte do corpo (multiplica o dano da arma); a cabeça depende da arma */
export const ZONE_MULT = { torso: 1, arm: 0.75, leg: 0.7 } as const;

export function zoneDamage(id: WeaponId, zone: 'head' | 'torso' | 'arm' | 'leg') {
  const w = WEAPONS[id];
  return w.damage * (zone === 'head' ? w.headMult : ZONE_MULT[zone]);
}

// ---------------------------------------------------------------- granadas

export type GrenadeKind = 'frag' | 'flash' | 'smoke';

export interface GrenadeDef {
  id: string;
  name: string;
  kind: GrenadeKind;
  /** segundos do lançamento até estourar (fumaça: no máximo; estoura antes se parar de rolar) */
  fuse: number;
  /** dano máximo (fragmentação) no centro */
  damage: number;
  /** raio de efeito em metros */
  radius: number;
}

export const GRENADES: Readonly<Record<string, GrenadeDef>> = {
  'gren-frag': { id: 'gren-frag', name: catalogEntry('gren-frag')!.name, kind: 'frag', fuse: 2.5, damage: catalogEntry('gren-frag')!.stats.damage, radius: 6 },
  'gren-flash': { id: 'gren-flash', name: catalogEntry('gren-flash')!.name, kind: 'flash', fuse: 1.6, damage: 0, radius: 20 },
  'gren-smoke': { id: 'gren-smoke', name: catalogEntry('gren-smoke')!.name, kind: 'smoke', fuse: 2.2, damage: 0, radius: 4.5 },
};

/** duração da nuvem de fumaça em segundos */
export const SMOKE_TIME = 15;
