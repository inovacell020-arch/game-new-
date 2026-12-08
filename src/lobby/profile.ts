// Perfil e escolhas do jogador no lobby, salvos no navegador.
// Tudo que vem do localStorage é validado: dado salvo nunca pode quebrar o lobby.

import { CHARACTERS, MAPS, MODES, mapById, type ModeId } from './data';

export const PROFILE_KEY = 'sfbr-lobby-v1';
export const NAME_MIN = 3;
export const NAME_MAX = 16;
const NAME_RE = /^[\p{L}\p{N}_\-. ]+$/u;

export interface Profile {
  name: string;
  /** moedas de exemplo até existir servidor (o nível vem das patentes: src/progression) */
  coins: number;
  characterId: string;
  mode: ModeId;
  mapId: string;
  /** volume da música do lobby, 0 a 1 */
  music: number;
}

export const DEFAULT_PROFILE: Profile = {
  name: 'Jogador', coins: 1250, characterId: CHARACTERS[0].id, mode: 'tdm', mapId: MAPS[0].id, music: 0.5,
};

/** Limpa o apelido. Devolve null se não for válido. */
export function cleanName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < NAME_MIN || name.length > NAME_MAX || !NAME_RE.test(name)) return null;
  return name;
}

export function loadProfile(raw: string | null): Profile {
  const out: Profile = { ...DEFAULT_PROFILE };
  if (!raw) return out;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return out; }
  if (!d || typeof d !== 'object') return out;
  const o = d as Record<string, unknown>;
  if (typeof o.name === 'string') out.name = cleanName(o.name) ?? out.name;
  if (typeof o.characterId === 'string' && CHARACTERS.some((c) => c.id === o.characterId)) out.characterId = o.characterId;
  if (typeof o.mode === 'string' && MODES.some((m) => m.id === o.mode)) out.mode = o.mode as ModeId;
  if (typeof o.mapId === 'string' && mapById(o.mapId)) out.mapId = o.mapId;
  if (typeof o.music === 'number' && Number.isFinite(o.music)) out.music = Math.min(1, Math.max(0, o.music));
  // mapa salvo pode não ter o modo salvo (ex.: dados antigos): volta para um mapa que tenha
  if (!mapById(out.mapId)!.modes.includes(out.mode)) out.mapId = MAPS.find((m) => m.modes.includes(out.mode))!.id;
  return out;
}

/** O que vai para o localStorage (moedas não: virão do servidor). */
export function saveProfile(p: Profile): string {
  return JSON.stringify({ name: p.name, characterId: p.characterId, mode: p.mode, mapId: p.mapId, music: p.music });
}
