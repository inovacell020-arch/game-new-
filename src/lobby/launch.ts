// Endereço do jogo com as escolhas do lobby. O jogo (index.html) pode ler
// esses parâmetros com `readLaunch(location.search)`; quem não reconhecer ignora.

import { mapById, modeById, type ModeId } from './data';

export interface Launch { mapId: string; mode: ModeId; roomId: number }

export function gameUrl(l: Launch): string {
  const q = new URLSearchParams({ mapa: l.mapId, modo: l.mode, sala: String(l.roomId) });
  return `./index.html?${q}`;
}

/** Lê e valida os parâmetros. Devolve null se faltar algo ou vier valor estranho. */
export function readLaunch(search: string): Launch | null {
  const q = new URLSearchParams(search);
  const mapId = q.get('mapa') ?? '', mode = q.get('modo') ?? '', room = Number(q.get('sala'));
  const map = mapById(mapId), m = modeById(mode);
  if (!map || !m || !map.modes.includes(m.id) || !Number.isInteger(room) || room <= 0) return null;
  return { mapId, mode: m.id, roomId: room };
}
