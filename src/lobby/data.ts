// Dados do lobby. Ainda não há servidor: as salas são de exemplo (mock),
// geradas com semente fixa para serem sempre iguais (bom para testes).
// Quando o servidor existir, troque `createMockRooms` por uma chamada de rede
// que devolva o mesmo formato `Room`.

export type ModeId = 'tdm' | 'bomb' | 'elim' | 'ffa';

export interface GameMode {
  id: ModeId;
  name: string;
  description: string;
  /** tamanhos de sala permitidos (total de jogadores) */
  sizes: readonly number[];
  teams: boolean;
}

export type ThumbShape = 'docks' | 'town' | 'plant' | 'market' | 'roof';

export interface GameMap {
  id: string;
  name: string;
  description: string;
  modes: readonly ModeId[];
  size: 'Pequeno' | 'Médio' | 'Grande';
  /** true = já existe no jogo; os outros são provisórios (em construção) */
  playable: boolean;
  /** cores e silhueta da miniatura desenhada por código (sem imagens) */
  thumb: { sky: [string, string]; ground: string; accent: string; shape: ThumbShape };
}

export interface Character {
  /** id fixo (salvo no navegador); o nome pode mudar */
  id: string;
  name: string;
  role: string;
  /** frase curta de apresentação */
  motto: string;
  colors: { suit: number; vest: number; skin: number; accent: number };
}

export interface Player {
  /** identificador único: o apelido pode repetir, o id não */
  id: string;
  name: string;
  level: number;
  ready: boolean;
}

/** id do próprio jogador neste navegador (o servidor dará um id de verdade depois) */
export const MY_ID = 'eu';

export interface Room {
  id: number;
  name: string;
  mode: ModeId;
  mapId: string;
  maxPlayers: number;
  /** id de quem manda na sala (pode trocar o mapa e iniciar) */
  host: string;
  teamA: Player[];
  /** vazio no modo sem equipes: todos ficam em teamA */
  teamB: Player[];
  locked: boolean;
  playing: boolean;
  ping: number;
}

export const MODES: readonly GameMode[] = [
  { id: 'tdm', name: 'Equipe vs Equipe', description: 'Duas equipes. Vence quem fizer mais abates.', sizes: [4, 8, 10, 16], teams: true },
  { id: 'bomb', name: 'Missão Bomba', description: 'Ataque planta o explosivo, defesa impede. Sem renascer.', sizes: [4, 8, 10], teams: true },
  { id: 'elim', name: 'Eliminação', description: 'Sem renascer. A última equipe de pé vence a rodada.', sizes: [4, 6, 8, 10], teams: true },
  { id: 'ffa', name: 'Todos contra Todos', description: 'Cada um por si. Primeiro a 30 abates vence.', sizes: [4, 8, 12], teams: false },
];

export const MAPS: readonly GameMap[] = [
  {
    id: 'porto', name: 'Porto', size: 'Grande', playable: true,
    description: 'Pátio de contêineres e armazém ao anoitecer.',
    modes: ['tdm', 'bomb', 'elim', 'ffa'],
    thumb: { sky: ['#2a3340', '#c8743a'], ground: '#2b2622', accent: '#d9822b', shape: 'docks' },
  },
  {
    id: 'vila-aurora', name: 'Vila Aurora', size: 'Médio', playable: true,
    description: 'Vila colorida ao amanhecer: praça com coreto, igreja, becos e lajes.',
    modes: ['tdm', 'elim', 'ffa'],
    thumb: { sky: ['#3d5468', '#a9b8b0'], ground: '#2f3a2c', accent: '#b5553a', shape: 'town' },
  },
  {
    id: 'usina-7', name: 'Usina 7', size: 'Médio', playable: true,
    description: 'Usina abandonada: salão das turbinas, passarela, túnel e pátio de tanques.',
    modes: ['tdm', 'bomb', 'ffa'],
    thumb: { sky: ['#1c2128', '#4d5560'], ground: '#1d1f23', accent: '#d8a531', shape: 'plant' },
  },
  {
    id: 'mercado', name: 'Mercado Central', size: 'Pequeno', playable: true,
    description: 'Feira coberta no fim da tarde. Combate rápido e de perto entre as bancas.',
    modes: ['tdm', 'elim', 'ffa'],
    thumb: { sky: ['#3a2f2a', '#b08a62'], ground: '#3b2d24', accent: '#3f8f7f', shape: 'market' },
  },
  {
    id: 'telhado', name: 'Telhado Norte', size: 'Pequeno', playable: true,
    description: 'Topo de quatro prédios ligados por pontes, à noite, com a cidade acesa.',
    modes: ['bomb', 'elim', 'ffa'],
    thumb: { sky: ['#0e1118', '#2c3346'], ground: '#23252d', accent: '#7aa6d8', shape: 'roof' },
  },
];

export const CHARACTERS: readonly Character[] = [
  { id: 'raio', name: 'Trovão', role: 'Assalto', motto: 'Entra primeiro. Sai por último.', colors: { suit: 0x3a4237, vest: 0x5b6148, skin: 0xb07a4f, accent: 0xf2b233 } },
  { id: 'sombra', name: 'Víbora', role: 'Atirador de elite', motto: 'Um tiro. Silêncio.', colors: { suit: 0x1e2024, vest: 0x34373d, skin: 0x7a4f33, accent: 0x6fb7d6 } },
  { id: 'brasa', name: 'Vulcão', role: 'Suporte pesado', motto: 'Ninguém fica para trás.', colors: { suit: 0x4a3127, vest: 0x6e4b35, skin: 0xd6a77a, accent: 0xff6a3d } },
];

export const modeById = (id: string): GameMode | undefined => MODES.find((m) => m.id === id);
export const mapById = (id: string): GameMap | undefined => MAPS.find((m) => m.id === id);
export const characterById = (id: string): Character | undefined => CHARACTERS.find((c) => c.id === id);
export const mapsForMode = (mode: ModeId): GameMap[] => MAPS.filter((m) => m.modes.includes(mode));

export const roomCount = (r: Room): number => r.teamA.length + r.teamB.length;
export const isFull = (r: Room): boolean => roomCount(r) >= r.maxPlayers;
export const findPlayer = (r: Room, id: string): Player | undefined => r.teamA.find((p) => p.id === id) ?? r.teamB.find((p) => p.id === id);

const ANIMALS = [
  'Tucano', 'Capivara', 'Jaguar', 'Sabia', 'Boto', 'Guara', 'Arara', 'Sucuri', 'Tatu', 'Gaviao',
  'Quati', 'Mico', 'Jacare', 'Onca', 'Urubu', 'Bentevi', 'Piranha', 'Tamandua', 'Cutia', 'Siriema',
];
const ROOM_NAMES = [
  'Só headshot', 'Treino de mira', 'Galera do Sul', 'Partida rápida', 'Sem camper', 'Clã Trovão',
  'Iniciantes bem-vindos', 'Rank sério', 'Noite de sexta', 'Vem que tem vaga', 'Equipe Norte', 'Desafio',
];

/** Gerador pseudoaleatório com semente (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rand: () => number, list: readonly T[]): T => list[Math.floor(rand() * list.length)];

function makePlayers(rand: () => number, count: number, roomId: number): Player[] {
  const used = new Set<string>();
  const out: Player[] = [];
  while (out.length < count) {
    const name = `${pick(rand, ANIMALS)}${Math.floor(rand() * 100)}`;
    if (used.has(name)) continue;
    used.add(name);
    out.push({ id: `bot-${roomId}-${out.length}`, name, level: 1 + Math.floor(rand() * 60), ready: rand() > 0.3 });
  }
  return out;
}

/** Divide jogadores entre as equipes, alternando (A, B, A, B...). */
export function splitTeams(players: Player[], teams: boolean): { teamA: Player[]; teamB: Player[] } {
  if (!teams) return { teamA: players, teamB: [] };
  return { teamA: players.filter((_, i) => i % 2 === 0), teamB: players.filter((_, i) => i % 2 === 1) };
}

export function createMockRooms(seed = 2018, count = 12): Room[] {
  const rand = rng(seed);
  const rooms: Room[] = [];
  for (let i = 0; i < count; i++) {
    const mode = pick(rand, MODES);
    const map = pick(rand, mapsForMode(mode.id));
    const maxPlayers = pick(rand, mode.sizes);
    const id = 101 + i;
    const players = makePlayers(rand, 1 + Math.floor(rand() * maxPlayers), id);
    rooms.push({
      id,
      name: ROOM_NAMES[i % ROOM_NAMES.length],
      mode: mode.id,
      mapId: map.id,
      maxPlayers,
      host: players[0].id,
      ...splitTeams(players, mode.teams),
      locked: rand() < 0.2,
      playing: rand() < 0.25,
      ping: 12 + Math.floor(rand() * 140),
    });
  }
  return rooms;
}
