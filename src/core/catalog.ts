// Catálogo de armas do Strike Force BR (só dados: o lobby importa sem puxar
// o renderizador). Tipos de arma que existem no mundo real; nomes, modelos e
// números são próprios do jogo.

export type WeaponClass = 'rifle' | 'smg' | 'shotgun' | 'sniper' | 'mg' | 'pistol' | 'grenade';
export type Slot = 'primary' | 'secondary' | 'grenade';

export interface CatalogStats {
  /** dano por bala (escopeta: por bago) */
  damage: number;
  /** disparos por minuto (granada: 0) */
  fireRate: number;
  /** balas no pente (granada: 1) */
  mag: number;
  /** segundos de recarga (granada: 0) */
  reload: number;
  /** 0 (quase nada) .. 1 (muito) */
  recoil: number;
  /** 0 (pesada) .. 1 (leve, anda rápido) */
  mobility: number;
}

export interface CatalogEntry {
  id: string;
  name: string;
  slot: Slot;
  cls: WeaponClass;
  blurb: string;
  stats: CatalogStats;
}

const W = (id: string, name: string, slot: Slot, cls: WeaponClass, blurb: string, s: [number, number, number, number, number, number]): CatalogEntry =>
  ({ id, name, slot, cls, blurb, stats: { damage: s[0], fireRate: s[1], mag: s[2], reload: s[3], recoil: s[4], mobility: s[5] } });

export const CATALOG: readonly CatalogEntry[] = [
  // --- Fuzis
  W('rifle', 'Fuzil R-47', 'primary', 'rifle', 'Fuzil de assalto pesado: muito dano, recuo forte.', [26, 600, 30, 2.1, 0.75, 0.55]),
  W('rifle-c4', 'Fuzil C-4', 'primary', 'rifle', 'Carabina precisa e controlável, dano um pouco menor.', [23, 680, 30, 2.0, 0.5, 0.6]),
  W('rifle-g5', 'Fuzil G-5', 'primary', 'rifle', 'Fuzil econômico com pente grande.', [22, 620, 35, 2.4, 0.6, 0.58]),
  W('rifle-f3', 'Fuzil F-3', 'primary', 'rifle', 'Bullpup de cadência alta, pente curto.', [21, 820, 25, 2.2, 0.55, 0.6]),
  W('rifle-a7', 'Fuzil A-7', 'primary', 'rifle', 'Bullpup com luneta leve (zoom 2x).', [24, 600, 30, 2.6, 0.45, 0.52]),
  // --- Precisão
  W('sniper-p338', 'Precisão P-338', 'primary', 'sniper', 'Ferrolho pesado: um tiro no peito derruba.', [115, 40, 5, 3.4, 1, 0.3]),
  W('sniper-s08', 'Precisão S-08', 'primary', 'sniper', 'Ferrolho leve: dá para correr e atirar rápido.', [75, 50, 10, 2.5, 0.6, 0.75]),
  W('sniper-g3a', 'Precisão G-3A', 'primary', 'sniper', 'Semiautomático com luneta, pesado.', [70, 200, 20, 3.5, 0.7, 0.35]),
  // --- Submetralhadoras
  W('smg-k5', 'Sub K-5', 'primary', 'smg', 'Submetralhadora clássica: estável e precisa.', [17, 800, 30, 2.4, 0.3, 0.8]),
  W('smg-u45', 'Sub U-45', 'primary', 'smg', 'Calibre grosso: mais dano, mais lenta.', [21, 600, 25, 3.1, 0.4, 0.78]),
  W('smg-p50', 'Sub P-50', 'primary', 'smg', 'Bullpup com pente de 50 balas.', [16, 900, 50, 3.3, 0.35, 0.82]),
  W('smg-m10', 'Sub M-10', 'primary', 'smg', 'Compacta e furiosa: cadência altíssima, pouca precisão.', [16, 1100, 30, 2.6, 0.65, 0.88]),
  W('smg-t9', 'Sub T-9', 'primary', 'smg', 'Compacta com supressor: tiro baixo, pouco recuo.', [15, 900, 30, 2.1, 0.25, 0.86]),
  // --- Escopetas
  W('shotgun', 'Escopeta C-12', 'primary', 'shotgun', 'Escopeta de bomba: 9 bagos de 12, devastadora de perto.', [12, 70, 7, 2.6, 0.9, 0.62]),
  W('shotgun-x12', 'Escopeta X-12', 'primary', 'shotgun', 'Escopeta automática: 6 bagos de 11, dispara rápido.', [11, 240, 7, 3.0, 0.75, 0.58]),
  // --- Metralhadora
  W('mg-l200', 'Metralhadora L-200', 'primary', 'mg', 'Metralhadora leve de 100 balas: segura o corredor.', [24, 750, 100, 5.5, 0.8, 0.35]),
  // --- Pistolas
  W('pistol', 'Pistola P-9', 'secondary', 'pistol', 'Pistola padrão: confiável, pente de 15.', [20, 430, 15, 1.4, 0.3, 1]),
  W('pistol-u45', 'Pistola U-45', 'secondary', 'pistol', 'Calibre .45 com supressor: mais dano, pente de 12.', [25, 380, 12, 1.6, 0.35, 1]),
  W('pistol-f7', 'Pistola F-7', 'secondary', 'pistol', 'Munição pequena e rápida, pente de 20.', [22, 450, 20, 1.6, 0.25, 1]),
  W('pistol-d50', 'Pistola D-50', 'secondary', 'pistol', 'Pistola pesada: tiro na cabeça derruba.', [48, 220, 7, 1.9, 0.85, 0.95]),
  // --- Granadas
  W('gren-frag', 'Granada de fragmentação', 'grenade', 'grenade', 'Explode 2,5 s depois de lançada: muito dano em volta.', [140, 0, 1, 0, 0, 1]),
  W('gren-flash', 'Granada de luz', 'grenade', 'grenade', 'Cega e ensurdece quem estiver olhando.', [0, 0, 1, 0, 0, 1]),
  W('gren-smoke', 'Granada de fumaça', 'grenade', 'grenade', 'Nuvem densa que bloqueia a visão por 15 s.', [0, 0, 1, 0, 0, 1]),
];

const BY_ID = new Map(CATALOG.map((e) => [e.id, e]));
export function catalogEntry(id: string): CatalogEntry | undefined { return BY_ID.get(id); }
