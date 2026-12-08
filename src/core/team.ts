// Times do treino (e, no futuro, das partidas). Nomes e cores originais.

export type TeamId = 'falcoes' | 'serpentes';

export interface Team { id: TeamId; name: string; motto: string; color: number; css: string }

export const TEAMS: readonly Team[] = Object.freeze([
  { id: 'falcoes', name: 'Falcões', motto: 'Força de resposta rápida', color: 0x2f8fff, css: '#3d93ff' },
  { id: 'serpentes', name: 'Serpentes', motto: 'Milícia do porto', color: 0xff2a14, css: '#ff5038' },
]);

export const TEAM_KEY = 'sfbr-time-v1';
export const DEFAULT_TEAM: TeamId = 'falcoes';

export const teamById = (id: string) => TEAMS.find((t) => t.id === id);
/** o time adversário (os bots do treino ficam nele) */
export const rivalOf = (id: TeamId) => TEAMS.find((t) => t.id !== id)!;

export function parseTeam(raw: string | null): TeamId {
  return raw && teamById(raw) ? (raw as TeamId) : DEFAULT_TEAM;
}
export function loadTeam(): TeamId {
  try { return parseTeam(localStorage.getItem(TEAM_KEY)); } catch { return DEFAULT_TEAM; }
}
export function saveTeam(id: TeamId) {
  try { localStorage.setItem(TEAM_KEY, id); } catch { /* opcional */ }
}
