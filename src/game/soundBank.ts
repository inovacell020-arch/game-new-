// Lista dos sons gravados (pasta public/sons/). Todos são gravações reais com
// licença CC0 (domínio público): origem de cada arquivo em public/sons/CREDITOS.md.
// Faltou um arquivo ou o navegador não abriu? O jogo cai no som sintetizado
// (audio.ts), então nada quebra.

/** nome lógico do som -> variações (uma é sorteada a cada uso) */
export type SampleKey =
  | 'pistol' | 'heavy-pistol' | 'smg' | 'rifle' | 'mg' | 'shotgun' | 'sniper' | 'suppressed'
  | 'far-light' | 'far-heavy'
  | 'explosion' | 'explosion-far' | 'debris'
  | 'pump' | 'bolt' | 'mag-out' | 'mag-in' | 'slide';

export const SOUND_FILES: Partial<Record<SampleKey, readonly string[]>> = {
  pistol: ['pistola-9mm-1.ogg', 'pistola-9mm-2.ogg', 'pistola-380-1.ogg', 'pistola-380-2.ogg'],
  'heavy-pistol': ['pistola-45-1.ogg', 'pistola-45-2.ogg', 'revolver-38-1.ogg'],
  smg: ['smg-9mm-1.ogg', 'smg-9mm-2.ogg', 'smg-762tok-1.ogg', 'smg-762tok-2.ogg'],
  rifle: ['fuzil-762-1.ogg', 'fuzil-762-2.ogg', 'fuzil-556-1.ogg', 'fuzil-556-2.ogg', 'fuzil-sks-1.ogg'],
  mg: ['mg-3030-1.ogg', 'mg-32-1.ogg', 'mg-32-2.ogg'],
  shotgun: ['escopeta-12-1.ogg', 'escopeta-12-2.ogg', 'escopeta-12-3.ogg'],
  sniper: ['sniper-3006-1.ogg', 'sniper-3006-2.ogg', 'sniper-762r-1.ogg'],
  'far-light': ['longe-pistola-1.ogg', 'longe-smg-1.ogg'],
  'far-heavy': ['longe-fuzil-1.ogg', 'longe-fuzil-2.ogg', 'longe-sniper-1.ogg', 'longe-sniper-2.ogg'],
  explosion: ['explosao-1.ogg', 'explosao-2.ogg'],
  'explosion-far': ['explosao-longe-1.ogg'],
};

/** volume de cada grupo (as gravações vêm com níveis diferentes) */
export const SAMPLE_GAIN: Partial<Record<SampleKey, number>> = {
  pistol: 1.1, 'heavy-pistol': 1.2, smg: 1.05, rifle: 1.2, mg: 1.25, shotgun: 1.3, sniper: 1.25,
  'far-light': 1, 'far-heavy': 1, explosion: 1.4, 'explosion-far': 1.2,
};
