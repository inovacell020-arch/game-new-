// Definições das armas (compartilhadas por jogo e, no futuro, servidor LAN).
// Modelos e nomes são próprios; os tipos de arma existem no mundo real.

export type WeaponId = 'rifle' | 'shotgun' | 'pistol';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  slot: 1 | 2 | 3;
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
  /** recuo vertical e horizontal por tiro (radianos) */
  kickPitch: number;
  kickYaw: number;
  /** tremor de câmera por tiro (0..1) */
  shake: number;
  range: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'Fuzil R-47', slot: 1, magSize: 30, reserve: 120, fireInterval: 0.1, reloadTime: 2.1,
    automatic: true, pellets: 1, damage: 26, spread: 0.004, moveSpread: 0.03, kickPitch: 0.016, kickYaw: 0.006, shake: 0.22, range: 200,
  },
  shotgun: {
    id: 'shotgun', name: 'Escopeta C-12', slot: 2, magSize: 7, reserve: 35, fireInterval: 0.85, reloadTime: 2.6,
    automatic: false, pellets: 9, damage: 12, spread: 0.06, moveSpread: 0.08, kickPitch: 0.06, kickYaw: 0.012, shake: 0.6, range: 60,
  },
  pistol: {
    id: 'pistol', name: 'Pistola P-9', slot: 3, magSize: 15, reserve: 60, fireInterval: 0.14, reloadTime: 1.4,
    automatic: false, pellets: 1, damage: 20, spread: 0.006, moveSpread: 0.02, kickPitch: 0.022, kickYaw: 0.004, shake: 0.15, range: 120,
  },
};

/** dano por parte do corpo (multiplica o dano da arma); a cabeça depende da arma */
export const ZONE_MULT = { torso: 1, arm: 0.75, leg: 0.7 } as const;
export const HEAD_MULT: Record<WeaponId, number> = { rifle: 2.5, shotgun: 1.6, pistol: 2.2 };

export function zoneDamage(id: WeaponId, zone: 'head' | 'torso' | 'arm' | 'leg') {
  return WEAPONS[id].damage * (zone === 'head' ? HEAD_MULT[id] : ZONE_MULT[zone]);
}

export const WEAPON_ORDER: WeaponId[] = ['rifle', 'shotgun', 'pistol'];
