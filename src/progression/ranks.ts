// As 90 patentes do Strike Force BR.
// O ritmo (XP total por patente) segue a curva do Warface; nomes e insígnias são nossos.

export type Tier = 'recruta' | 'soldado' | 'cabo' | 'sargento' | 'subtenente' | 'oficial' | 'general' | 'elite1' | 'elite2' | 'elite3';

export interface Rank {
  /** 1..90 */
  level: number;
  name: string;
  tier: Tier;
  /** posição dentro do grupo, começando em 1 (vira número de divisas/estrelas) */
  step: number;
  /** XP total necessário para chegar nesta patente */
  xp: number;
}

// XP total das patentes 1..60. Da 61 em diante sobe 568.200 por patente.
const XP_1_60 = [
  0, 700, 1400, 2400, 3900, 5800, 8100, 11100, 14600, 18800,
  23800, 29600, 36300, 44100, 53000, 63000, 74500, 87400, 102000, 118400,
  136700, 157200, 180000, 205200, 233300, 264400, 298700, 336500, 378000, 423700,
  473700, 528400, 588200, 653400, 724400, 801600, 885500, 976400, 1074800, 1181100,
  1296000, 1419700, 1552900, 1696200, 1849900, 2014800, 2191200, 2380000, 2581500, 2796400,
  3025300, 3268800, 3527500, 3801900, 4092800, 4400600, 4726000, 5069500, 5431800, 6000000,
];
const ELITE_STEP_XP = 568_200;

const GROUPS: { tier: Tier; names: string[] }[] = [
  { tier: 'recruta', names: ['Novato', 'Recruta', 'Recruta de 2ª Classe', 'Recruta de 1ª Classe', 'Recruta Veterano'] },
  { tier: 'soldado', names: ['Soldado', 'Soldado de 2ª Classe', 'Soldado de 1ª Classe', 'Soldado Experiente', 'Soldado de Elite'] },
  { tier: 'cabo', names: ['Especialista', 'Especialista Sênior', 'Técnico', 'Batedor', 'Cabo', 'Cabo de 1ª Classe', 'Cabo-Chefe', 'Líder de Esquadra'] },
  { tier: 'sargento', names: ['3º Sargento', '2º Sargento', '1º Sargento', 'Sargento de Equipe', 'Sargento de Pelotão', 'Sargento de Artilharia',
    'Sargento-Mestre', 'Sargento-Chefe', 'Sargento de Companhia', 'Sargento de Batalhão', 'Sargento-Mor', 'Sargento-Mor de Comando'] },
  { tier: 'subtenente', names: ['Aspirante', 'Subtenente', 'Subtenente de 1ª Classe', 'Suboficial', 'Suboficial-Chefe', 'Intendente', 'Oficial Júnior', 'Oficial Sênior'] },
  { tier: 'oficial', names: ['Segundo-Tenente', 'Primeiro-Tenente', 'Tenente', 'Tenente Veterano', 'Capitão-Tenente', 'Capitão',
    'Capitão de Reconhecimento', 'Capitão de Operações', 'Major', 'Tenente-Coronel', 'Coronel', 'Coronel de Comando'] },
  { tier: 'general', names: ['General de Brigada', 'General de Divisão', 'General de Corpo', 'General de Exército', 'General Comandante',
    'Alto General', 'Comandante Supremo', 'Marechal', 'Marechal de Campo', 'Lenda da Força'] },
];

const ELITE_TITLES = ['Tenente', 'Primeiro-Tenente', 'Capitão', 'Major', 'Tenente-Coronel', 'Coronel',
  'General de Brigada', 'General de Divisão', 'General de Exército', 'Marechal'];

/** Os três esquadrões de elite (patentes 61 a 90). */
export const SQUADS: { tier: Tier; name: string }[] = [
  { tier: 'elite1', name: 'Esquadrão Tempestade' },
  { tier: 'elite2', name: 'Esquadrão Aço Negro' },
  { tier: 'elite3', name: 'Esquadrão Fênix' },
];

function build(): Rank[] {
  const out: Rank[] = [];
  for (const g of GROUPS) g.names.forEach((name, i) => out.push({ level: out.length + 1, name, tier: g.tier, step: i + 1, xp: XP_1_60[out.length] }));
  for (const s of SQUADS) ELITE_TITLES.forEach((t, i) => {
    const level = out.length + 1;
    out.push({ level, name: `${t} · ${s.name}`, tier: s.tier, step: i + 1, xp: XP_1_60[59] + (level - 60) * ELITE_STEP_XP });
  });
  return out;
}

export const RANKS: readonly Rank[] = Object.freeze(build());
export const MAX_LEVEL = RANKS.length;
