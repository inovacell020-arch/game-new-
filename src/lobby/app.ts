// Tela do lobby: personagem 3D no centro, menus nas laterais, botão JOGAR,
// lista de salas, escolha de mapa/modo e configurações.
// Sem servidor ainda: salas e outros jogadores são simulados (marcados no código).

import { catalogEntry, type CatalogEntry, type WeaponClass } from '../core/catalog';
import { loadLoadout, MAX_GRENADES, saveLoadout, type Loadout } from '../core/loadout';
import { formatCountdown, matchBlock, type MatchBlock, MAX_LEVEL, PERF_KEYS, PERF_LABELS, PROGRESS_KEY, RANKS, SQUADS, XP_RULES, loadProgress, matchHistory, type HistoryEntry, rankBadge, rankInfo, showPendingRankUp, type Rank } from '../progression';
import { applyPreset, loadSettings, matchPreset, PRESETS, RANGES, type PresetName, type Settings } from '../core/settings';
import { CHARACTERS, MAPS, MODES, MY_ID, characterById, findPlayer, createMockRooms, isFull, mapById, mapsForMode, modeById, roomCount, type GameMap, type ModeId, type Player, type Room } from './data';
import { h, toast, trustedSvg } from './dom';
import { CATEGORIES, SLOT_NAMES, equip, isEquipped, statBars, unequipGrenade, weaponsOf } from './armory';
import { gunPic, gunSvg } from './gunArt';
import { gameUrl } from './launch';
import { CharacterPreview } from './preview';
import { cleanName, loadProfile, NAME_MAX, PROFILE_KEY, saveProfile, type Profile } from './profile';
import { changeRoomMap, createRoom, everyoneReady, filterRooms, joinRoom, leaveAll, quickMatch, ROOM_NAME_MAX, setReady, type RoomFilter } from './rooms';
import { mapThumbSvg } from './thumbs';
import type { Account, Result } from '../account/accounts';
import { LobbyMusic } from './music';
import { NetClient, serverAvailable } from '../net/client';
import { isOnlineMode, type ServerMsg } from '../net/protocol';
import { friendsApi, type FriendsApi, type PlayerCard } from '../account/friends';
import { CR_RULES, CURRENCY, RARITY, RENT_DAYS, SELL_RATE, SKINS, crForMatch, weaponPrice, type Skin } from './shop';

/** Mesma chave que o jogo usa (src/main.ts). Se o jogo mudar a versão, mude aqui também. */
export const GAME_SETTINGS_KEY = 'sfbr-graficos-v3';

type Panel = 'none' | 'maps' | 'rooms' | 'create' | 'settings' | 'characters' | 'armory' | 'ranks' | 'shop' | 'friends';
/** painéis que deixam o personagem à vista (o 3D continua desenhando) */
const SIDE_PANELS: readonly Panel[] = ['characters', 'armory'];

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, v: string): void { try { localStorage.setItem(key, v); } catch { /* modo privado: segue sem salvar */ } }

/** Conta que entrou no lobby (tela de login em src/account). */
export interface LobbySession {
  account: Account;
  rename(nick: string): Promise<Result>;
  logout(): Promise<void>;
}

export class Lobby {
  private profile: Profile = loadProfile(read(PROFILE_KEY));
  private settings: Settings = loadSettings(read(GAME_SETTINGS_KEY));
  private rooms: Room[] = createMockRooms();
  /** conectado ao servidor do modo online (null = salas de exemplo, sem servidor) */
  private net: NetClient | null = null;
  /** id deste jogador nas salas (o servidor dá um id de verdade) */
  private myId = MY_ID;
  private roomId: number | null = null;
  private panel: Panel = 'none';
  private filter: RoomFilter = { mode: 'all', hideFull: false, query: '' };
  private selectedRoom: number | null = null;
  /** castigo por abandono (patentes): enquanto durar, não dá para entrar em partida */
  private block: MatchBlock = matchBlock();
  private blockTimer = 0;
  private timers: number[] = []; // jogadores simulados ficando prontos
  private startTimer = 0; // dono simulado iniciando a partida
  private preview: CharacterPreview | null = null;
  private loadout: Loadout = loadLoadout();
  /** grenadeSlot: espaço de granada escolhido na faixa de cima, ou -1 (automático: primeiro vazio) */
  /** lastClick: última arma clicada pelo jogador (o 2º clique nela equipa; a escolhida automaticamente não) */
  private readonly music: LobbyMusic;
  private lastMusic = 0.5;
  // amigos: FriendsApi da parte de contas (versão local por enquanto; servidor depois)
  private readonly friendsApi: FriendsApi = friendsApi();
  private fr = { tab: 'amigos' as 'amigos' | 'busca' | 'pendentes', q: '', me: null as { id: string; nick: string } | null,
    list: [] as PlayerCard[], incoming: [] as PlayerCard[], outgoing: [] as PlayerCard[], results: [] as PlayerCard[], removing: '' };
  private frSearchTimer = 0;
  private frOff: () => void = () => {};
  private shop: { tab: 'armas' | 'skins' | 'ganhar'; cls: WeaponClass; selected: string } = { tab: 'armas', cls: 'rifle', selected: 'rifle' };
  private armory: { cls: WeaponClass; selected: string; grenadeSlot: number; lastClick: string } = { cls: 'rifle', selected: '', grenadeSlot: -1, lastClick: '' };

  private readonly el = {
    top: h('header', { class: 'topbar' }),
    left: h('nav', { class: 'side left', 'aria-label': 'Menu' }),
    right: h('aside', { class: 'side right' }),
    stage: h('div', { class: 'stage' }),
    charName: h('div', { class: 'char-name' }),
    charBar: h('div', { class: 'char-bar' }),
    layer: h('div', { class: 'layer', hidden: true }),
  };

  constructor(root: HTMLElement, private readonly session: LobbySession) {
    root.classList.add('lobby');
    this.music = new LobbyMusic(this.profile.music);
    if (this.profile.music > 0) this.lastMusic = this.profile.music;
    this.buildCharBar();
    root.append(
      h('div', { class: 'bg' }), this.el.stage, h('div', { class: 'vignette' }),
      this.el.top, this.el.left, this.el.right, this.el.charBar, this.el.layer,
    );
    try {
      this.preview = new CharacterPreview(this.el.stage);
      this.preview.setCharacter(this.character());
      this.preview.setWeapon(catalogEntry(this.loadout.primary)!);
    } catch {
      // sem WebGL: o lobby funciona igual, só sem o boneco 3D
      this.el.stage.append(h('p', { class: 'no-3d' }, 'Seu navegador não mostrou o 3D. O lobby funciona normalmente.'));
    }
    addEventListener('keydown', this.onKey);
    this.renderAll();
    // voltou de uma partida: mostra XP ganho ou a nova patente (o módulo limpa sozinho)
    showPendingRankUp(root);
    this.checkBlock(); // castigo por abandono: começa a contagem se houver
    // amigos: carrega já (o botão mostra quantos pedidos chegaram) e acompanha mudanças
    this.frOff = this.friendsApi.onChange(() => void this.refreshFriends());
    void this.refreshFriends();
    addEventListener('storage', this.onStorage);
    addEventListener('resize', this.onResize);
  }

  // ---------- atalhos de estado

  private character() { return characterById(this.profile.characterId) ?? CHARACTERS[0]; }
  private me(): Player { return { id: this.myId, name: this.profile.name, level: rankInfo(loadProgress().xp).level, ready: false }; }
  /**
   * Página aberta pelo servidor do jogo (npm run online / iniciar-servidor.bat):
   * troca as salas de exemplo pelas salas de verdade. Sem servidor, nada muda.
   */
  async goOnline(): Promise<void> {
    if (!(await serverAvailable())) return;
    const net = new NetClient({ name: this.profile.name, level: rankInfo(loadProgress().xp).level });
    try { await net.connect(); } catch (e) { toast(`Servidor online: ${(e as Error).message}`, 'warn'); return; }
    this.net = net;
    this.myId = net.id;
    this.clearTimers();
    this.rooms = [];
    this.roomId = null;
    this.selectedRoom = null;
    net.on(this.onNet);
    net.onClose = (why) => {
      this.net = null; this.myId = MY_ID; this.roomId = null;
      this.rooms = createMockRooms();
      toast(`${why} Atualize a página para reconectar.`, 'warn');
      this.renderAll();
    };
    net.send({ t: 'rooms' });
    document.body.classList.add('online');
    toast('Conectado ao servidor: as salas agora são de verdade.');
    this.renderAll();
  }

  private onNet = (m: ServerMsg): void => {
    if (m.t === 'rooms') {
      this.rooms = m.rooms;
      if (this.panel === 'rooms' || this.myRoom()) this.renderLayer();
    } else if (m.t === 'room') {
      const was = this.roomId;
      this.roomId = m.room?.id ?? null;
      if (m.room) { this.rooms = this.rooms.some((r) => r.id === m.room!.id) ? this.rooms.map((r) => (r.id === m.room!.id ? m.room! : r)) : [m.room, ...this.rooms]; this.panel = 'none'; this.draft = null; }
      if (was !== this.roomId || m.room) this.renderLayer();
    } else if (m.t === 'launch') {
      if (this.blocked()) { this.net?.send({ t: 'leave' }); return; }
      location.href = `${gameUrl({ mapId: m.mapId, mode: m.mode as ModeId, roomId: m.room })}&online=1`;
    } else if (m.t === 'error') toast(m.msg, 'warn');
  };

  private myRoom(): Room | undefined { return this.rooms.find((r) => r.id === this.roomId); }

  private saveProfile(): void { write(PROFILE_KEY, saveProfile(this.profile)); }
  private saveSettings(): void { write(GAME_SETTINGS_KEY, JSON.stringify(this.settings)); }

  private open(p: Panel): void {
    this.panel = p;
    this.renderLayer();
  }

  /** XP mudou em outra aba (ex.: partida aberta ao lado): atualiza o nível na barra de cima. */
  private onStorage = (e: StorageEvent): void => {
    if (e.key !== PROGRESS_KEY) return;
    this.checkBlock();
    this.renderTop();
    if (this.panel === 'ranks') this.renderLayer();
  };

  /** Relê o castigo; enquanto houver, atualiza a contagem uma vez por segundo. */
  private checkBlock(): void {
    const was = this.block.blocked;
    this.block = matchBlock();
    if (this.block.blocked && !this.blockTimer) this.blockTimer = window.setInterval(() => this.checkBlock(), 1000);
    if (!this.block.blocked && this.blockTimer) { clearInterval(this.blockTimer); this.blockTimer = 0; }
    if (was || this.block.blocked) {
      this.renderRight();
      if (this.panel === 'rooms' || this.panel === 'create' || this.myRoom()) this.renderLayer();
    }
  }

  /** Painel lateral aberto: o personagem vai para o espaço vazio à direita dele, inteiro e sem escurecer. */
  private fitSide(panel: HTMLElement): void {
    if (!panel.isConnected) return;
    const W = this.el.layer.clientWidth || innerWidth;
    const right = panel.getBoundingClientRect().right - this.el.layer.getBoundingClientRect().left;
    this.el.layer.style.setProperty('--panel-end', `${Math.round(right)}px`);
    // tela estreita (painel quase inteiro): deixa o personagem atrás, no centro
    const free = W - right;
    this.preview?.setShift(free > W * 0.22 ? (right + free / 2) / W - 0.5 : 0);
  }

  private blockText(): string { return `Castigo por abandono: pode jogar de novo em ${formatCountdown(this.block.msLeft)}`; }

  /** Barra entrada em partida/sala durante o castigo (também protege atalhos, não só os botões). */
  private blocked(): boolean {
    this.block = matchBlock();
    if (!this.block.blocked) return false;
    toast(this.blockText(), 'warn');
    return true;
  }

  private onResize = (): void => {
    const panel = this.el.layer.firstElementChild;
    if (this.el.layer.classList.contains('side-layer') && panel instanceof HTMLElement) this.fitSide(panel);
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    if (this.panel === 'create') this.open('rooms');
    else if (this.panel !== 'none') this.open('none');
  };

  private renderAll(): void {
    this.renderTop();
    this.renderLeft();
    this.renderRight();
    this.renderCharName();
    this.renderLayer();
  }

  // ---------- barra de cima

  private renderTop(): void {
    const p = this.profile;
    const rank = rankInfo(loadProgress().xp);
    const tip = rank.next ? `${rank.name} · faltam ${rank.xpToNext.toLocaleString('pt-BR')} XP para ${rank.next.name}` : `${rank.name} · patente máxima`;
    this.el.top.replaceChildren(
      h('div', { class: 'brand' }, h('b', {}, 'STRIKE FORCE'), h('span', {}, 'BR')),
      h('button', { class: 'profile', title: tip, 'aria-label': `Perfil de ${p.name}: ${tip}. Abrir patentes`, onclick: () => this.open('ranks') },
        trustedSvg(rankBadge(rank.level, 38), 'avatar badge'),
        h('span', { class: 'who' },
          h('b', {}, p.name),
          h('span', { class: 'lvl' }, `${rank.name.toUpperCase()} · NÍVEL ${rank.level}`, h('i', { style: `--x:${Math.round(rank.progress * 100)}%` })))),
      h('div', { class: 'spacer' }),
      h('button', { class: 'coins', title: `${CURRENCY.name} (${CURRENCY.short}): ganhos jogando. Abrir loja`, 'aria-label': `${p.coins} ${CURRENCY.name}. Abrir loja`, onclick: () => this.open('shop') }, h('span', { class: 'coin' }), p.coins.toLocaleString('pt-BR')),
      h('button', { class: 'icon-btn', 'aria-label': p.music > 0 ? 'Música: desligar' : 'Música: ligar', title: p.music > 0 ? 'Desligar música' : 'Ligar música',
        onclick: () => this.setMusic(p.music > 0 ? 0 : this.lastMusic) }, speakerIcon(p.music > 0)),
      h('button', { class: 'icon-btn', 'aria-label': 'Configurações', title: 'Configurações', onclick: () => this.open('settings') }, gearIcon()),
    );
  }

  // ---------- menu da esquerda

  private renderLeft(): void {
    const soon = (label: string) => h('button', { class: 'side-btn soon', onclick: () => toast(`${label}: em breve.`) }, h('span', {}, label), h('em', {}, 'EM BREVE'));
    this.el.left.replaceChildren(
      h('button', { class: 'side-btn', onclick: () => this.open('characters') }, h('span', {}, 'Personagem')),
      h('button', { class: 'side-btn', onclick: () => this.openArmory() }, h('span', {}, 'Armazém')),
      h('button', { class: 'side-btn', onclick: () => this.open('ranks') }, h('span', {}, 'Ranking')),
      h('button', { class: 'side-btn', onclick: () => this.open('shop') }, h('span', {}, 'Loja'), h('em', {}, 'EM BREVE')),
      soon('Missões'),
      h('button', { class: 'side-btn', onclick: () => this.openFriends() }, h('span', {}, 'Amigos'),
        this.fr.incoming.length ? h('em', { class: 'badge-count', 'aria-label': `${this.fr.incoming.length} pedidos de amizade` }, String(this.fr.incoming.length)) : null),
    );
  }

  // ---------- lado direito: modo/mapa, salas e JOGAR

  private renderRight(): void {
    const map = mapById(this.profile.mapId)!, mode = modeById(this.profile.mode)!;
    this.el.right.replaceChildren(
      h('button', { class: 'map-card', onclick: () => this.open('maps'), 'aria-label': `Trocar mapa e modo. Atual: ${map.name}, ${mode.name}` },
        trustedSvg(mapThumbSvg(map), 'thumb'),
        h('span', { class: 'map-meta' },
          h('small', {}, mode.name.toUpperCase()),
          h('b', {}, map.name),
          !map.playable && h('em', { class: 'tag' }, 'EM CONSTRUÇÃO')),
        h('span', { class: 'swap' }, 'TROCAR')),
      h('div', { class: 'row2' },
        h('button', { class: 'btn ghost', onclick: () => this.open('rooms') }, 'SALAS'),
        h('button', { class: 'btn ghost', disabled: this.block.blocked, onclick: () => this.openCreate() }, 'CRIAR SALA')),
      this.loadoutStrip(),
      this.block.blocked
        ? h('button', { class: 'play off', disabled: true, title: this.blockText() }, h('b', {}, formatCountdown(this.block.msLeft)), h('small', {}, 'castigo por abandono'))
        : h('button', { class: 'play', onclick: () => this.quickPlay() }, h('b', {}, 'JOGAR'), h('small', {}, 'partida rápida')),
    );
  }

  private buildCharBar(): void {
    const step = (d: number) => () => {
      const i = CHARACTERS.findIndex((c) => c.id === this.profile.characterId);
      this.pickCharacter(CHARACTERS[(i + d + CHARACTERS.length) % CHARACTERS.length].id);
    };
    this.el.charBar.append(
      h('button', { class: 'arrow', 'aria-label': 'Personagem anterior', onclick: step(-1) }, '‹'),
      this.el.charName,
      h('button', { class: 'arrow', 'aria-label': 'Próximo personagem', onclick: step(1) }, '›'));
  }

  private renderCharName(): void {
    const c = this.character();
    this.el.charName.replaceChildren(h('small', {}, c.role.toUpperCase()), h('b', {}, c.name), h('i', {}, `“${c.motto}”`));
    // pequena entrada animada a cada troca
    this.el.charName.classList.remove('enter'); void this.el.charName.offsetWidth; this.el.charName.classList.add('enter');
  }

  private pickCharacter(id: string): void {
    if (id === this.profile.characterId) return;
    this.profile.characterId = id;
    this.saveProfile();
    this.preview?.setCharacter(this.character());
    this.renderCharName();
    if (this.panel === 'characters') this.renderLayer();
  }

  // ---------- camada de painéis

  private renderLayer(): void {
    const room = this.myRoom();
    let content: HTMLElement | null = null;
    if (room) content = this.roomView(room);
    else if (this.panel === 'maps') content = this.mapsPanel();
    else if (this.panel === 'rooms') content = this.roomsPanel();
    else if (this.panel === 'create') content = this.createPanel();
    else if (this.panel === 'settings') content = this.settingsPanel();
    else if (this.panel === 'characters') content = this.charactersPanel();
    else if (this.panel === 'armory') content = this.armoryPanel();
    else if (this.panel === 'ranks') content = this.ranksPanel();
    else if (this.panel === 'shop') content = this.shopPanel();
    else if (this.panel === 'friends') content = this.friendsPanel();
    const prev = document.activeElement;
    const keepFocus = prev instanceof HTMLElement && this.el.layer.contains(prev);
    const focusKey = keepFocus ? prev.dataset.focus : undefined;
    this.el.layer.hidden = !content;
    const side = !room && SIDE_PANELS.includes(this.panel);
    this.el.layer.classList.toggle('side-layer', side);
    this.el.layer.replaceChildren(...(content ? [content] : []));
    // painel aberto: o resto da tela fica fora do alcance do Tab e de leitores de tela
    for (const el of [this.el.top, this.el.left, this.el.right, this.el.stage, this.el.charBar]) el.inert = !!content;
    // painel grande cobre o personagem: para de desenhar o 3D
    this.preview?.setActive(!content || side);
    this.preview?.setShift(0);
    if (side && content) requestAnimationFrame(() => this.fitSide(content));
    if (!content) return;
    // re-renderizou com o foco dentro: volta para o mesmo controle (marcado com data-focus);
    // painel novo ou controle sumiu: campo com autofocus, senão o primeiro botão
    const again = focusKey ? content.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`) : null;
    if (again && !(again as HTMLButtonElement).disabled) again.focus();
    else if (!keepFocus || !prev.isConnected || again) (content.querySelector<HTMLElement>('[autofocus]') ?? content.querySelector<HTMLElement>('button'))?.focus();
  }

  private panelShell(title: string, body: HTMLElement[], opts: { wide?: boolean; onClose?: () => void } = {}): HTMLElement {
    const close = opts.onClose ?? (() => this.open('none'));
    return h('section', { class: `panel${opts.wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('header', {}, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Fechar', onclick: close }, '✕')),
      ...body);
  }

  private modeTabs(current: string, onPick: (id: ModeId | 'all') => void, withAll = false): HTMLElement {
    const items: { id: ModeId | 'all'; name: string }[] = [...(withAll ? [{ id: 'all' as const, name: 'Todos' }] : []), ...MODES];
    return h('div', { class: 'tabs', role: 'tablist' },
      ...items.map((m) => h('button', { role: 'tab', 'data-focus': `tab-${m.id}`, 'aria-selected': String(m.id === current), class: m.id === current ? 'on' : '', onclick: () => onPick(m.id) }, m.name)));
  }

  // ----- mapas e modo

  private mapsPanel(): HTMLElement {
    const mode = modeById(this.profile.mode)!;
    const pickMode = (id: ModeId | 'all') => {
      if (id === 'all') return;
      this.profile.mode = id;
      if (!mapById(this.profile.mapId)!.modes.includes(id)) this.profile.mapId = mapsForMode(id)[0].id;
      this.saveProfile(); this.renderRight(); this.renderLayer();
    };
    const grid = h('div', { class: 'map-grid' }, ...MAPS.map((m) => this.mapTile(m, m.modes.includes(mode.id), m.id === this.profile.mapId, () => {
      this.profile.mapId = m.id;
      this.saveProfile(); this.renderRight(); this.open('none');
    })));
    return this.panelShell('Modo e mapa', [this.modeTabs(mode.id, pickMode), h('p', { class: 'muted' }, mode.description), grid], { wide: true });
  }

  private mapTile(m: GameMap, enabled: boolean, selected: boolean, pick: () => void): HTMLElement {
    return h('button', { class: `map-tile${selected ? ' on' : ''}`, disabled: !enabled, 'aria-pressed': String(selected), onclick: pick, title: enabled ? m.description : 'Esse mapa não tem esse modo' },
      trustedSvg(mapThumbSvg(m), 'thumb'),
      h('span', { class: 'tile-meta' },
        h('b', {}, m.name),
        h('small', {}, `${m.size} · ${m.description}`),
        !m.playable && h('em', { class: 'tag' }, 'EM CONSTRUÇÃO')));
  }

  // ----- lista de salas

  private roomsPanel(): HTMLElement {
    const list = filterRooms(this.rooms, this.filter);
    if (this.selectedRoom !== null && !list.some((r) => r.id === this.selectedRoom)) this.selectedRoom = null;
    const selected = list.find((r) => r.id === this.selectedRoom);
    const search = h('input', { type: 'search', placeholder: 'Buscar sala ou número', value: this.filter.query, 'aria-label': 'Buscar sala', maxlength: ROOM_NAME_MAX });
    search.addEventListener('input', () => {
      this.filter.query = search.value;
      // re-renderiza só a lista e o detalhe para não perder o foco do campo
      const now = filterRooms(this.rooms, this.filter);
      if (!now.some((r) => r.id === this.selectedRoom)) this.selectedRoom = null;
      table.replaceWith(table = this.roomTable(now));
      detail.replaceWith(detail = this.roomDetail(now.find((r) => r.id === this.selectedRoom)));
    });
    const hide = h('input', { type: 'checkbox', checked: this.filter.hideFull, 'data-focus': 'hide' });
    hide.addEventListener('change', () => { this.filter.hideFull = hide.checked; this.renderLayer(); });
    let table = this.roomTable(list);
    let detail = this.roomDetail(selected);
    return this.panelShell('Salas', [
      this.modeTabs(this.filter.mode, (id) => { this.filter.mode = id; this.renderLayer(); }, true),
      h('div', { class: 'toolbar' },
        search,
        h('label', { class: 'check' }, hide, 'Esconder cheias e em jogo'),
        h('button', { class: 'btn ghost small', onclick: () => this.refreshRooms() }, 'ATUALIZAR'),
        h('button', { class: 'btn small', onclick: () => this.openCreate() }, 'CRIAR SALA')),
      h('div', { class: 'rooms-split' }, table, detail),
    ], { wide: true });
  }

  private roomTable(list: Room[]): HTMLElement {
    if (!list.length) return h('div', { class: 'room-table empty' }, h('p', {}, 'Nenhuma sala encontrada.'), h('button', { class: 'btn small', onclick: () => this.openCreate() }, 'Criar uma sala'));
    return h('div', { class: 'room-table', role: 'listbox', 'aria-label': 'Salas' },
      h('div', { class: 'room-row head', 'aria-hidden': 'true' }, h('span', {}, 'Nº'), h('span', {}, 'Sala'), h('span', {}, 'Modo'), h('span', {}, 'Mapa'), h('span', {}, 'Jogadores'), h('span', {}, 'Ping')),
      ...list.map((r) => {
        const n = roomCount(r), full = isFull(r);
        const status = r.playing ? 'EM JOGO' : full ? 'CHEIA' : '';
        return h('button', {
          class: `room-row${r.id === this.selectedRoom ? ' on' : ''}${status ? ' busy' : ''}`, role: 'option', 'data-focus': `room-${r.id}`, 'aria-selected': String(r.id === this.selectedRoom),
          onclick: () => { this.selectedRoom = r.id; this.renderLayer(); },
          ondblclick: () => this.tryJoin(r.id, ''),
        },
        h('span', { class: 'num' }, String(r.id)),
        h('span', { class: 'name' }, r.locked ? lockIcon() : null, r.name, status && h('em', { class: 'tag' }, status)),
        h('span', {}, modeById(r.mode)!.name),
        h('span', {}, mapById(r.mapId)!.name),
        h('span', { class: 'fill' }, h('i', { style: `--x:${(n / r.maxPlayers) * 100}%` }), `${n}/${r.maxPlayers}`),
        h('span', { class: `ping ${r.ping < 60 ? 'good' : r.ping < 110 ? 'mid' : 'bad'}` }, `${r.ping} ms`));
      }));
  }

  private roomDetail(r: Room | undefined): HTMLElement {
    if (!r) return h('div', { class: 'room-detail empty' }, h('p', {}, 'Escolha uma sala na lista.'), h('p', { class: 'muted' }, 'Clique duas vezes para entrar direto.'));
    const map = mapById(r.mapId)!;
    const pass = h('input', { type: 'password', placeholder: 'Senha da sala', 'aria-label': 'Senha da sala', maxlength: 20 });
    const blocked = r.playing || isFull(r) || this.block.blocked;
    return h('div', { class: 'room-detail' },
      trustedSvg(mapThumbSvg(map), 'thumb'),
      h('h3', {}, r.name),
      h('p', { class: 'muted' }, `Sala ${r.id} · ${modeById(r.mode)!.name} · ${map.name}`),
      h('p', {}, `${roomCount(r)} de ${r.maxPlayers} jogadores · dono: `, h('b', {}, findPlayer(r, r.host)?.name ?? '—')),
      r.locked ? pass : null,
      h('button', { class: 'btn', disabled: blocked, onclick: () => this.tryJoin(r.id, pass.value) }, r.playing ? 'EM JOGO' : isFull(r) ? 'SALA CHEIA' : this.block.blocked ? `CASTIGO ${formatCountdown(this.block.msLeft)}` : 'ENTRAR'));
  }

  private refreshRooms(): void {
    if (this.net) { this.net.send({ t: 'rooms' }); toast('Lista de salas atualizada.'); return; }
    // simulado: gera outra lista; a sala em que o jogador está (se houver) continua
    const mine = this.myRoom();
    this.rooms = [...(mine ? [mine] : []), ...createMockRooms((Date.now() & 0xffff) + 1).filter((r) => !mine || r.id !== mine.id)];
    this.selectedRoom = null; // os números agora são de outras salas
    this.renderLayer();
    toast('Lista de salas atualizada.');
  }

  private tryJoin(id: number, password: string): void {
    if (this.blocked()) return;
    if (this.net) { this.net.send({ t: 'join', room: id, password }); return; }
    const res = joinRoom(this.rooms, id, this.me(), password);
    if (!res.ok) { toast(res.reason, 'warn'); return; }
    this.enterRoom(res.rooms, res.room);
  }

  // ----- criar sala

  /** Rascunho da sala sendo criada (sobrevive a re-renderizações do painel). */
  private draft: { name: string; mode: ModeId; mapId: string; size: number; locked: boolean; password: string } | null = null;

  private openCreate(): void {
    if (this.blocked()) return;
    this.draft = this.newDraft();
    this.open('create');
  }

  private newDraft(): NonNullable<Lobby['draft']> {
    const mode = modeById(this.profile.mode)!;
    const mapId = mapsForMode(mode.id).some((m) => m.id === this.profile.mapId) ? this.profile.mapId : mapsForMode(mode.id)[0].id;
    return { name: `Sala do ${this.profile.name}`.slice(0, ROOM_NAME_MAX), mode: mode.id, mapId, size: mode.sizes.includes(8) ? 8 : mode.sizes[0], locked: false, password: '' };
  }

  private createPanel(): HTMLElement {
    const d = this.draft ??= this.newDraft(), mode = modeById(d.mode)!, map = mapById(d.mapId)!;
    const redraw = () => this.renderLayer();
    // nome: atualiza a prévia sem re-renderizar (não perde o cursor)
    const count = h('small', { class: 'count' }, `${d.name.length}/${ROOM_NAME_MAX}`);
    const previewName = h('b', {}, d.name.trim() || 'Sem nome');
    const name = h('input', { value: d.name, maxlength: ROOM_NAME_MAX, autofocus: true, 'aria-label': 'Nome da sala', 'data-focus': 'room-name' });
    name.addEventListener('input', () => {
      d.name = name.value;
      count.textContent = `${d.name.length}/${ROOM_NAME_MAX}`;
      previewName.textContent = d.name.trim() || 'Sem nome';
    });
    const dice = h('button', { type: 'button', class: 'icon-btn dice', 'aria-label': 'Sortear nome', title: 'Sortear nome', 'data-focus': 'dice',
      onclick: () => { d.name = ROOM_IDEAS[Math.floor(Math.random() * ROOM_IDEAS.length)]; redraw(); } }, svgIcon(DICE, 'ic'));
    const modes = h('div', { class: 'mode-cards', role: 'radiogroup', 'aria-label': 'Modo' }, ...MODES.map((m) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(m.id === d.mode), class: `mode-card${m.id === d.mode ? ' on' : ''}`, 'data-focus': `mode-${m.id}`,
        onclick: () => {
          d.mode = m.id;
          if (!mapById(d.mapId)!.modes.includes(m.id)) d.mapId = mapsForMode(m.id)[0].id;
          if (!m.sizes.includes(d.size)) d.size = m.sizes.includes(8) ? 8 : m.sizes[0];
          redraw();
        } },
      modeIcon(m.id), h('b', {}, m.name), h('small', {}, m.description))));
    const maps = h('div', { class: 'map-strip', role: 'radiogroup', 'aria-label': 'Mapa' }, ...MAPS.map((m) => {
      const ok = m.modes.includes(d.mode);
      return h('button', { type: 'button', role: 'radio', 'aria-checked': String(m.id === d.mapId), class: `map-mini${m.id === d.mapId ? ' on' : ''}`, disabled: !ok, 'data-focus': `map-${m.id}`,
        title: ok ? m.description : `Não tem ${mode.name}`, onclick: () => { d.mapId = m.id; redraw(); } },
      trustedSvg(mapThumbSvg(m), 'thumb'), h('span', {}, m.name), !m.playable && h('em', { class: 'tag' }, 'EM CONSTRUÇÃO'));
    }));
    const sizes = h('div', { class: 'seg sizes', role: 'radiogroup', 'aria-label': 'Jogadores' }, ...mode.sizes.map((n) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === d.size), class: n === d.size ? 'on' : '', 'data-focus': `size-${n}`,
        onclick: () => { d.size = n; redraw(); } }, mode.teams ? `${n / 2} x ${n / 2}` : `${n}`)));
    const pass = h('input', { type: 'password', maxlength: 20, placeholder: 'Senha da sala', 'aria-label': 'Senha', value: d.password, 'data-focus': 'pass' });
    pass.addEventListener('input', () => { d.password = pass.value; });
    const lock = h('button', { type: 'button', role: 'switch', 'aria-checked': String(d.locked), class: `switch${d.locked ? ' on' : ''}`, 'data-focus': 'lock',
      onclick: () => { d.locked = !d.locked; redraw(); } }, h('i', {}), d.locked ? 'Sala com senha' : 'Sala aberta');
    // prévia ao vivo: como a sala vai aparecer na lista
    const half = mode.teams ? d.size / 2 : d.size;
    const dots = (cls: string) => h('div', { class: `dots ${cls}` }, ...Array.from({ length: half }, (_, i) => h('i', { class: i === 0 && cls !== 'b' ? 'me' : '' })));
    const preview = h('aside', { class: 'room-preview' },
      trustedSvg(mapThumbSvg(map), 'thumb'),
      h('div', { class: 'rp-body' },
        h('small', {}, mode.name.toUpperCase()),
        h('div', { class: 'rp-name' }, d.locked ? lockIcon() : null, previewName),
        h('p', { class: 'muted' }, `${map.name} · ${map.size}${map.playable ? '' : ' · em construção'}`),
        mode.teams
          ? h('div', { class: 'vs' }, h('span', {}, 'ALFA'), dots('a'), h('em', {}, 'VS'), dots('b'), h('span', {}, 'BRAVO'))
          : h('div', { class: 'vs' }, dots('ffa')),
        h('p', { class: 'muted' }, `1/${d.size} jogadores · você é o dono`)));
    const form = h('form', { class: 'create-form' },
      h('div', { class: 'cf-main' },
        h('label', { class: 'field' }, h('span', {}, 'Nome da sala ', count), h('span', { class: 'name-row' }, name, dice)),
        h('div', { class: 'field' }, h('span', {}, 'Modo'), modes),
        h('div', { class: 'field' }, h('span', {}, 'Mapa'), maps),
        h('div', { class: 'field' }, h('span', {}, 'Jogadores'), sizes),
        h('div', { class: 'field' }, lock, d.locked ? pass : null)),
      h('div', { class: 'cf-side' }, preview,
        h('div', { class: 'row2' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => this.open('rooms') }, 'VOLTAR'),
          h('button', { type: 'submit', class: 'btn' }, 'CRIAR SALA'))));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.blocked()) return;
      if (d.locked && !d.password.trim()) { toast('Digite a senha ou deixe a sala aberta.', 'warn'); pass.focus(); return; }
      if (this.net) {
        if (!isOnlineMode(d.mode)) { toast(`${modeById(d.mode)!.name} ainda não tem online. Escolha Equipe vs Equipe ou Todos contra Todos.`, 'warn'); return; }
        this.net.send({ t: 'create', name: d.name, mode: d.mode, mapId: d.mapId, maxPlayers: d.size, password: d.locked ? d.password : '' });
        return;
      }
      const res = createRoom(this.rooms, { name: d.name, mode: d.mode, mapId: d.mapId, maxPlayers: d.size, password: d.locked ? d.password : '' }, this.me());
      if (!res.ok) { toast(res.reason, 'warn'); return; }
      this.draft = null;
      this.enterRoom(res.rooms, res.room);
    });
    return this.panelShell('Criar sala', [form], { wide: true, onClose: () => this.open('rooms') });
  }

  // ----- dentro da sala

  private enterRoom(rooms: Room[], room: Room): void {
    this.rooms = rooms;
    this.roomId = room.id;
    this.panel = 'none';
    this.simulateOthersReady(room);
    this.renderLayer();
  }

  /** SIMULADO: sem servidor, os outros jogadores ficam prontos sozinhos aos poucos. */
  private simulateOthersReady(room: Room): void {
    this.clearTimers();
    const others = [...room.teamA, ...room.teamB].filter((p) => !p.ready && p.id !== this.myId && p.id !== room.host);
    others.forEach((p, i) => {
      this.timers.push(window.setTimeout(() => {
        if (this.roomId !== room.id) return;
        this.rooms = setReady(this.rooms, room.id, p.id, true);
        this.renderLayer();
      }, 1200 + i * 900 + Math.random() * 800));
    });
  }

  private clearTimers(): void {
    this.timers.forEach(clearTimeout); this.timers = [];
    clearTimeout(this.startTimer); this.startTimer = 0;
  }

  private leaveRoom(): void {
    this.clearTimers();
    if (this.net) this.net.send({ t: 'leave' });
    else this.rooms = leaveAll(this.rooms, this.myId);
    this.roomId = null;
    this.open('rooms');
  }

  private roomView(r: Room): HTMLElement {
    const map = mapById(r.mapId)!, mode = modeById(r.mode)!;
    const meP = findPlayer(r, this.myId);
    const host = r.host === this.myId;
    const allReady = everyoneReady(r);
    const slots = mode.teams ? r.maxPlayers / 2 : r.maxPlayers;
    const team = (label: string, list: Player[], cls: string) => h('div', { class: `team ${cls}` },
      h('h3', {}, label),
      ...Array.from({ length: slots }, (_, i) => {
        const p = list[i];
        if (!p) return h('div', { class: 'slot empty' }, 'vaga livre');
        return h('div', { class: `slot${p.id === this.myId ? ' me' : ''}` },
          h('span', { class: 'lv', title: `Nível ${p.level}` }, trustedSvg(rankBadge(p.level, 20), 'badge')),
          h('span', { class: 'pn' }, p.name),
          p.id === r.host ? h('em', { class: 'tag host' }, 'DONO') : h('em', { class: `tag ${p.ready ? 'ok' : ''}` }, p.ready ? 'PRONTO' : 'ESPERANDO'));
      }));
    const mapSelect = h('select', { 'aria-label': 'Trocar mapa da sala', disabled: !host },
      ...mapsForMode(r.mode).map((m) => h('option', { value: m.id, selected: m.id === r.mapId }, m.playable ? m.name : `${m.name} (em construção)`)));
    mapSelect.addEventListener('change', () => { if (this.net) { this.net.send({ t: 'map', mapId: mapSelect.value }); return; } this.rooms = changeRoomMap(this.rooms, r.id, mapSelect.value, this.myId); this.renderLayer(); });
    const action = host
      ? h('button', { class: 'play small', 'data-focus': 'start', disabled: !allReady || this.block.blocked, title: this.block.blocked ? this.blockText() : allReady ? '' : 'Esperando todos ficarem prontos', onclick: () => this.launch(r) }, h('b', {}, 'INICIAR'), h('small', {}, this.block.blocked ? `castigo ${formatCountdown(this.block.msLeft)}` : allReady ? 'todos prontos' : 'esperando jogadores'))
      : h('button', { class: `play small${meP?.ready ? ' off' : ''}`, 'data-focus': 'ready', onclick: () => this.toggleReady(r) }, h('b', {}, meP?.ready ? 'CANCELAR' : 'PRONTO'), h('small', {}, meP?.ready ? 'esperando o dono' : 'marcar pronto'));
    return h('section', { class: 'panel wide room-view', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Sala ${r.id}` },
      h('header', {},
        h('h2', {}, h('span', { class: 'num' }, `#${r.id}`), r.name, r.locked ? lockIcon() : null),
        h('button', { class: 'btn ghost small', onclick: () => this.leaveRoom() }, 'SAIR DA SALA')),
      h('div', { class: 'room-body' },
        h('div', { class: 'teams' },
          mode.teams ? team('EQUIPE ALFA', r.teamA, 'a') : team('JOGADORES', r.teamA, 'a'),
          mode.teams ? team('EQUIPE BRAVO', r.teamB, 'b') : null),
        h('div', { class: 'room-side' },
          trustedSvg(mapThumbSvg(map), 'thumb'),
          h('p', {}, h('b', {}, map.name), ` · ${mode.name}`),
          !map.playable && h('p', { class: 'warn' }, 'Mapa em construção. Por enquanto só o Porto abre no jogo.'),
          h('label', { class: 'stack' }, host ? 'Mapa (você é o dono)' : 'Mapa (só o dono troca)', mapSelect),
          h('p', { class: 'muted' }, `${roomCount(r)}/${r.maxPlayers} jogadores · ${mode.description}`),
          action)));
  }

  private toggleReady(r: Room): void {
    const ready = !findPlayer(r, this.myId)?.ready;
    if (this.net) { this.net.send({ t: 'ready', ready }); return; }
    this.rooms = setReady(this.rooms, r.id, this.myId, ready);
    clearTimeout(this.startTimer);
    this.startTimer = 0;
    this.renderLayer();
    if (!ready) return;
    const map = mapById(r.mapId)!;
    if (!map.playable) {
      // SIMULADO: o dono não consegue iniciar num mapa em construção; avisa e desfaz o pronto
      toast(`${map.name} ainda está em construção. Escolha uma sala no Porto ou crie a sua.`, 'warn');
      this.rooms = setReady(this.rooms, r.id, this.myId, false);
      this.renderLayer();
      return;
    }
    this.armSimulatedStart(r.id);
  }

  /** SIMULADO: o dono inicia uns segundos depois de todos estarem prontos (confere de novo a cada segundo). */
  private armSimulatedStart(roomId: number, delay = 3000): void {
    this.startTimer = window.setTimeout(() => {
      const room = this.myRoom();
      if (!room || room.id !== roomId || !findPlayer(room, this.myId)?.ready) return;
      if (!everyoneReady(room)) { this.armSimulatedStart(roomId, 1000); return; }
      toast('O dono da sala iniciou a partida.');
      this.launch(room);
    }, delay);
  }

  private quickPlay(): void {
    if (this.blocked()) return;
    // online: só os modos que o servidor já tem
    const modeId: ModeId = this.net && !isOnlineMode(this.profile.mode) ? 'tdm' : this.profile.mode;
    const room = quickMatch(this.rooms, modeId, this.profile.mapId);
    if (room) { this.tryJoin(room.id, ''); return; }
    // nenhuma sala aberta: cria uma com as escolhas atuais
    const mode = modeById(modeId)!;
    if (this.net) {
      const mapId = mapById(this.profile.mapId)?.playable ? this.profile.mapId : 'porto';
      this.net.send({ t: 'create', name: `Sala do ${this.profile.name}`.slice(0, ROOM_NAME_MAX), mode: mode.id, mapId, maxPlayers: mode.sizes[1] ?? mode.sizes[0], password: '' });
      return;
    }
    const res = createRoom(this.rooms, { name: 'Partida rápida', mode: mode.id, mapId: this.profile.mapId, maxPlayers: mode.sizes[1] ?? mode.sizes[0], password: '' }, this.me());
    if (res.ok) this.enterRoom(res.rooms, res.room);
  }

  private launch(r: Room): void {
    if (this.blocked()) return;
    const map = mapById(r.mapId)!;
    if (!map.playable) { toast(`${map.name} ainda está em construção. Troque para o Porto para jogar.`, 'warn'); return; }
    this.clearTimers();
    if (this.net) { this.net.send({ t: 'start' }); return; }
    location.href = gameUrl({ mapId: map.id, mode: r.mode, roomId: r.id });
  }

  // ----- armazém (escolher e equipar armas)

  private openArmory(cls?: WeaponClass, selected?: string, grenadeSlot = -1): void {
    const c = cls ?? catalogEntry(this.loadout.primary)!.cls;
    this.armory.grenadeSlot = grenadeSlot;
    this.armory.lastClick = '';
    this.armory.cls = c;
    this.armory.selected = selected ?? this.equippedOf(c) ?? weaponsOf(c)[0].id;
    this.open('armory');
  }

  /** Arma equipada dessa categoria, se houver. */
  private equippedOf(cls: WeaponClass): string | undefined {
    return [this.loadout.primary, this.loadout.secondary, ...this.loadout.grenades].find((id) => catalogEntry(id)?.cls === cls);
  }

  private setLoadout(l: Loadout): void {
    const primaryChanged = l.primary !== this.loadout.primary;
    this.loadout = saveLoadout(l);
    if (primaryChanged) this.preview?.setWeapon(catalogEntry(this.loadout.primary)!);
    this.renderRight();
    this.renderLayer();
  }

  /** Resumo do equipamento no lado direito da tela principal. */
  private loadoutStrip(): HTMLElement {
    const p = catalogEntry(this.loadout.primary)!, s = catalogEntry(this.loadout.secondary)!;
    const nades = this.loadout.grenades.map((id) => catalogEntry(id)!);
    return h('button', { class: 'loadout-mini', onclick: () => this.openArmory(), 'aria-label': `Equipamento: ${p.name}, ${s.name}. Abrir Armazém` },
      gunPic(p),
      h('span', { class: 'lm-text' }, h('b', {}, p.name), h('small', {}, `${s.name} · ${nades.length ? nades.map((g) => g.name.replace('Granada de ', '')).join(' + ') : 'sem granadas'}`)),
      h('span', { class: 'swap' }, 'ARMAZÉM'));
  }

  private armoryPanel(): HTMLElement {
    const a = this.armory, l = this.loadout;
    const sel = catalogEntry(a.selected) ?? weaponsOf(a.cls)[0];
    const slot = (label: string, id: string | undefined, on: boolean, onPick: () => void, onClear?: () => void, focus = '') =>
      h('div', { class: `ls-slot${on ? ' on' : ''}` },
        h('button', { class: 'ls-main', onclick: onPick, 'data-focus': focus },
          h('small', {}, label),
          id ? gunPic(catalogEntry(id)!) : h('span', { class: 'gun empty' }, 'vazio'),
          h('b', {}, id ? catalogEntry(id)!.name : 'Escolher')),
        onClear && id ? h('button', { class: 'ls-x', 'aria-label': `Tirar ${catalogEntry(id)!.name}`, onclick: onClear }, '✕') : null);
    const strip = h('div', { class: 'ls' },
      slot(SLOT_NAMES.primary, l.primary, sel.id === l.primary, () => this.openArmory(catalogEntry(l.primary)!.cls, l.primary), undefined, 'slot-p'),
      slot(SLOT_NAMES.secondary, l.secondary, sel.id === l.secondary, () => this.openArmory('pistol', l.secondary), undefined, 'slot-s'),
      // granada: destaca o espaço sendo editado (a mesma granada pode estar nos dois)
      ...Array.from({ length: MAX_GRENADES }, (_, i) => slot(`${SLOT_NAMES.grenade} ${i + 1}`, l.grenades[i], a.cls === 'grenade' && a.grenadeSlot === Math.min(i, l.grenades.length), () => {
        this.openArmory('grenade', l.grenades[i], Math.min(i, l.grenades.length));
      }, () => this.setLoadout(unequipGrenade(l, i)), `slot-g${i}`)));
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, ...CATEGORIES.map((c) =>
      h('button', { role: 'tab', 'data-focus': `cat-${c.cls}`, 'aria-selected': String(c.cls === a.cls), class: c.cls === a.cls ? 'on' : '',
        onclick: () => this.openArmory(c.cls) }, c.name)));
    const grid = h('div', { class: 'gun-grid' }, ...weaponsOf(a.cls).map((e) =>
      h('button', { class: `gun-tile${e.id === sel.id ? ' on' : ''}`, 'aria-pressed': String(e.id === sel.id), 'data-focus': `gun-${e.id}`,
        // 1º clique escolhe; clicar de novo na mesma arma equipa
        onclick: () => {
          if (this.armory.lastClick === e.id) { if (!(e.slot !== 'grenade' && isEquipped(this.loadout, e.id))) this.equipSelected(e); return; }
          this.armory.selected = this.armory.lastClick = e.id; this.renderLayer();
        } },
      gunPic(e),
      h('b', {}, e.name),
      isEquipped(l, e.id) && h('em', { class: 'tag ok' }, 'EQUIPADA'))));
    return this.panelShell('Armazém', [strip, tabs, h('div', { class: 'armory-body' }, grid, this.gunDetail(sel))], { wide: true });
  }

  private gunDetail(e: CatalogEntry): HTMLElement {
    const l = this.loadout;
    let actions: HTMLElement;
    if (e.slot === 'grenade') {
      actions = h('div', { class: 'row2' }, ...Array.from({ length: MAX_GRENADES }, (_, i) =>
        h('button', { class: `btn${l.grenades[i] === e.id ? ' ghost' : ''}`, 'data-focus': `eq-g${i}`, disabled: i > l.grenades.length,
          onclick: () => this.equipSelected(e, i) }, l.grenades[i] === e.id ? `NA GRANADA ${i + 1}` : `EQUIPAR NA ${i + 1}`)));
    } else {
      const on = isEquipped(l, e.id);
      actions = h('button', { class: `btn${on ? ' ghost' : ''}`, 'data-focus': 'eq', disabled: on, onclick: () => this.equipSelected(e) },
        on ? 'EQUIPADA' : `EQUIPAR COMO ${SLOT_NAMES[e.slot].toUpperCase()}`);
    }
    return h('div', { class: 'gun-detail' },
      gunPic(e, 'gun big'),
      h('h3', {}, e.name),
      h('p', { class: 'muted' }, e.blurb),
      h('div', { class: 'stats' }, ...statBars(e).map((b) =>
        h('div', { class: 'stat' }, h('span', {}, b.label), h('i', { style: `--x:${Math.round(b.value * 100)}%` }), h('output', {}, b.text)))),
      actions,
      e.slot === 'primary' ? h('p', { class: 'muted' }, 'A arma principal aparece na mão do seu personagem.') : null,
      h('p', { class: 'muted' }, 'Clique de novo numa arma para equipar. A partida começa com as armas equipadas.'));
  }

  private equipSelected(e: CatalogEntry, grenadeIndex?: number): void {
    const want = grenadeIndex ?? (this.armory.grenadeSlot >= 0 ? this.armory.grenadeSlot : undefined);
    const idx = e.slot === 'grenade' && want !== undefined ? Math.min(want, this.loadout.grenades.length, MAX_GRENADES - 1) : undefined;
    this.setLoadout(equip(this.loadout, e.id, idx));
    toast(`${e.name} equipada.`);
  }

  // ----- amigos (lista, busca por apelido ou ID, pedidos pendentes)

  private async refreshFriends(): Promise<void> {
    const api = this.friendsApi;
    const [me, list, pend] = await Promise.all([api.me(), api.friends(), api.pending()]);
    Object.assign(this.fr, { me, list, incoming: pend.incoming, outgoing: pend.outgoing });
    if (this.fr.q) this.fr.results = await api.search(this.fr.q);
    this.renderLeft();
    if (this.panel === 'friends') this.renderLayer();
  }

  private openFriends(tab?: 'amigos' | 'busca' | 'pendentes'): void {
    if (tab) this.fr.tab = tab;
    else if (this.fr.incoming.length) this.fr.tab = 'pendentes';
    this.open('friends');
    void this.refreshFriends();
  }

  private async friendAction(fn: () => Promise<unknown>, ok?: string): Promise<void> {
    try {
      const res = await fn();
      if (res && typeof res === 'object' && 'ok' in res && !(res as { ok: boolean }).ok) { toast((res as unknown as { reason: string }).reason, 'warn'); return; }
      if (ok) toast(ok);
    } catch { toast('Não deu certo agora. Tente de novo.', 'warn'); }
    await this.refreshFriends();
  }

  private friendsPanel(): HTMLElement {
    const f = this.fr, api = this.friendsApi;
    const friendIds = new Set(f.list.map((p) => p.id)), sent = new Set(f.outgoing.map((p) => p.id)), got = new Set(f.incoming.map((p) => p.id));
    const row = (p: PlayerCard, ...actions: (HTMLElement | null)[]) => h('div', { class: 'friend-row' },
      h('span', { class: `dot ${p.online ? 'on' : ''}`, title: p.online ? 'Online' : 'Offline' }),
      trustedSvg(rankBadge(p.level, 30), 'badge'),
      h('span', { class: 'fr-who' }, h('b', {}, p.nick), h('small', {}, `ID ${p.id} · nível ${p.level} · ${p.online ? 'online' : 'offline'}`)),
      h('span', { class: 'fr-act' }, ...actions));
    const btn = (label: string, onclick: () => void, cls = 'btn small', focus = '') => h('button', { class: cls, onclick, 'data-focus': focus }, label);
    const me = h('div', { class: 'my-id' },
      h('span', {}, 'Seu ID: ', h('b', {}, f.me?.id ?? '…')),
      btn('COPIAR', () => {
        if (!f.me) return;
        navigator.clipboard?.writeText(f.me.id).then(() => toast('ID copiado. Mande para seu amigo te adicionar.'), () => toast(`Seu ID: ${f.me!.id}`));
      }, 'btn ghost small', 'copy-id'),
      h('small', { class: 'muted' }, 'Seu amigo te acha pelo apelido ou por este ID.'));
    const tab = (id: typeof f.tab, label: string) => h('button', { role: 'tab', 'data-focus': `fr-${id}`, 'aria-selected': String(f.tab === id), class: f.tab === id ? 'on' : '',
      onclick: () => { f.tab = id; this.renderLayer(); } }, label);
    const tabs = h('div', { class: 'tabs', role: 'tablist' },
      tab('amigos', `Amigos (${f.list.length})`), tab('busca', 'Buscar'), tab('pendentes', `Pendentes${f.incoming.length ? ` (${f.incoming.length})` : ''}`));
    let body: HTMLElement;
    if (f.tab === 'amigos') {
      body = f.list.length
        ? h('div', { class: 'friend-list' }, ...f.list.map((p) => row(p,
            btn('CONVIDAR', () => toast('Convite para sala: chega junto com o modo online.'), 'btn small', `inv-${p.id}`),
            f.removing === p.id
              ? btn('CONFIRMAR', () => { f.removing = ''; void this.friendAction(() => api.remove(p.id), `${p.nick} saiu da sua lista.`); }, 'btn small danger', `rm-${p.id}`)
              : btn('REMOVER', () => { f.removing = p.id; this.renderLayer(); }, 'btn ghost small', `rm-${p.id}`))))
        : h('p', { class: 'muted' }, 'Nenhum amigo ainda. Use a aba Buscar para adicionar pelo apelido ou ID.');
    } else if (f.tab === 'busca') {
      const input = h('input', { value: f.q, placeholder: 'Apelido ou ID (ex.: 48213907)', 'aria-label': 'Buscar jogador por apelido ou ID', maxlength: 24, 'data-focus': 'fr-q' });
      input.addEventListener('input', () => {
        f.q = input.value;
        clearTimeout(this.frSearchTimer);
        this.frSearchTimer = window.setTimeout(async () => { f.results = await api.search(f.q); if (this.panel === 'friends') this.renderLayer(); }, 250);
      });
      const q = f.q.trim().replace(/^#/, '');
      const results = q.length < 2
        ? h('p', { class: 'muted' }, 'Digite pelo menos 2 letras do apelido, ou o ID inteiro.')
        : f.results.length
          ? h('div', { class: 'friend-list' }, ...f.results.map((p) => row(p,
              friendIds.has(p.id) ? h('em', { class: 'tag ok' }, 'AMIGO')
                : sent.has(p.id) ? h('em', { class: 'tag' }, 'PEDIDO ENVIADO')
                : got.has(p.id) ? btn('ACEITAR', () => void this.friendAction(() => api.accept(p.id), `${p.nick} agora é seu amigo.`), 'btn small', `ac-${p.id}`)
                : btn('ADICIONAR', () => void this.friendAction(() => api.sendRequest(p.id), `Pedido enviado para ${p.nick}.`), 'btn small', `add-${p.id}`))))
          : h('p', { class: 'muted' }, 'Ninguém encontrado com esse apelido ou ID.');
      body = h('div', { class: 'friend-search' }, input, results);
    } else {
      body = h('div', {},
        h('h3', {}, 'Pedidos recebidos'),
        f.incoming.length
          ? h('div', { class: 'friend-list' }, ...f.incoming.map((p) => row(p,
              btn('ACEITAR', () => void this.friendAction(() => api.accept(p.id), `${p.nick} agora é seu amigo.`), 'btn small', `ac-${p.id}`),
              btn('RECUSAR', () => void this.friendAction(() => api.decline(p.id)), 'btn ghost small', `dc-${p.id}`))))
          : h('p', { class: 'muted' }, 'Nenhum pedido novo.'),
        h('h3', {}, 'Pedidos enviados'),
        f.outgoing.length
          ? h('div', { class: 'friend-list' }, ...f.outgoing.map((p) => row(p,
              h('em', { class: 'tag' }, 'ESPERANDO'),
              btn('CANCELAR', () => void this.friendAction(() => api.decline(p.id)), 'btn ghost small', `cc-${p.id}`))))
          : h('p', { class: 'muted' }, 'Você não tem pedidos esperando resposta.'));
    }
    return this.panelShell('Amigos', [me, tabs, body], { wide: true });
  }

  // ----- loja (em breve): armas por CR (alugar ou para sempre, vender) e skins

  private shopPanel(): HTMLElement {
    const sh = this.shop;
    const n = (v: number) => v.toLocaleString('pt-BR');
    const cr = (v: number) => h('span', { class: 'cr' }, h('span', { class: 'coin' }), n(v));
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, ...([['armas', 'Armas'], ['skins', 'Skins'], ['ganhar', `Como ganhar ${CURRENCY.short}`]] as const).map(([id, name]) =>
      h('button', { role: 'tab', 'data-focus': `shop-${id}`, 'aria-selected': String(sh.tab === id), class: sh.tab === id ? 'on' : '', onclick: () => { sh.tab = id; this.renderLayer(); } }, name)));
    const banner = h('div', { class: 'shop-soon' }, h('b', {}, 'EM BREVE'),
      h('span', {}, `A loja abre numa próxima atualização. Os preços abaixo são provisórios. Seu saldo: `), cr(this.profile.coins));
    let body: HTMLElement;
    if (sh.tab === 'armas') {
      const cats = h('div', { class: 'tabs small', role: 'tablist' }, ...CATEGORIES.map((c) =>
        h('button', { role: 'tab', 'data-focus': `shop-cat-${c.cls}`, 'aria-selected': String(c.cls === sh.cls), class: c.cls === sh.cls ? 'on' : '',
          onclick: () => { sh.cls = c.cls; sh.selected = weaponsOf(c.cls)[0].id; this.renderLayer(); } }, c.name)));
      const sel = catalogEntry(sh.selected) ?? weaponsOf(sh.cls)[0];
      const grid = h('div', { class: 'gun-grid' }, ...weaponsOf(sh.cls).map((e) => {
        const pr = weaponPrice(e);
        return h('button', { class: `gun-tile${e.id === sel.id ? ' on' : ''}`, 'aria-pressed': String(e.id === sel.id), 'data-focus': `shop-gun-${e.id}`,
          onclick: () => { sh.selected = e.id; this.renderLayer(); } },
          gunPic(e), h('b', {}, e.name),
          pr.starter ? h('em', { class: 'tag ok' }, 'PADRÃO') : cr(pr.permanent));
      }));
      const pr = weaponPrice(sel);
      const row = (label: string, v: number) => h('div', { class: 'price-row' }, h('span', {}, label), cr(v), h('button', { class: 'btn ghost', disabled: true }, 'EM BREVE'));
      const detail = h('div', { class: 'gun-detail shop-detail' },
        gunPic(sel, 'gun big'), h('h3', {}, sel.name), h('p', { class: 'muted' }, sel.blurb),
        pr.starter
          ? h('p', {}, 'Arma padrão: já vem com a conta, de graça.')
          : h('div', { class: 'prices' },
            h('small', {}, `PATENTE MÍNIMA: NÍVEL ${pr.minLevel}`),
            ...RENT_DAYS.map((d) => row(`Alugar ${d} ${d === 1 ? 'dia' : 'dias'}`, pr.rent[d])),
            row('Para sempre', pr.permanent),
            h('div', { class: 'price-row sell' }, h('span', {}, `Vender (volta ${Math.round(SELL_RATE * 100)}%)`), cr(pr.sell), h('span', {}))),
        h('p', { class: 'muted' }, 'Alugada, a arma some do Armazém quando o tempo acaba. Comprada para sempre, dá para vender depois.'));
      body = h('div', {}, cats, h('div', { class: 'armory-body' }, grid, detail));
    } else if (sh.tab === 'skins') {
      body = h('div', { class: 'skin-grid' }, ...SKINS.map((k) => this.skinCard(k, cr)));
    } else {
      const R = CR_RULES;
      const ex = (label: string, v: number) => h('li', {}, label, ': ', h('b', {}, `${n(v)} ${CURRENCY.short}`));
      body = h('div', { class: 'rank-rules' },
        h('h3', {}, `Como ganhar ${CURRENCY.name}`),
        h('ul', {},
          h('li', {}, h('b', {}, `${R.perMinute} ${CURRENCY.short}`), ` por minuto jogado (conta até ${R.maxMinutes} min)`),
          h('li', {}, 'Vitória vale o tempo inteiro, empate ', h('b', {}, `${R.factor.draw * 100}%`), ', derrota ', h('b', {}, `${R.factor.loss * 100}%`)),
          h('li', {}, h('b', {}, `+${R.perKill}`), ' por abate, ', h('b', {}, `+${R.perObjective}`), ` por objetivo (até +${R.maxBonus} por partida)`),
          h('li', {}, 'Primeira vitória do dia: ', h('b', {}, `+${R.firstWinOfDay}`)),
          h('li', { class: 'bad' }, 'Abandonar partida: não ganha nada')),
        h('h3', {}, 'Exemplos (partida de 10 min)'),
        h('ul', {},
          ex('Vitória com 12 abates', crForMatch({ result: 'win', minutes: 10, kills: 12 })),
          ex('Derrota com 5 abates', crForMatch({ result: 'loss', minutes: 10, kills: 5 })),
          ex('Primeira vitória do dia, 15 abates', crForMatch({ result: 'win', minutes: 10, kills: 15, firstWin: true }))),
        h('p', { class: 'muted' }, `Uma arma boa para sempre custa umas 10 a 15 vitórias. Alugar por 1 dia sai bem mais barato. Valores provisórios.`));
    }
    return this.panelShell('Loja', [banner, tabs, body], { wide: true });
  }

  private skinCard(k: Skin, cr: (v: number) => HTMLElement): HTMLElement {
    const e = catalogEntry(k.weapon)!, r = RARITY[k.rarity];
    const svg = gunSvg(e, k.color);
    // o padrão (camuflado, listras...) só aparece dentro do desenho da arma: máscara com o mesmo SVG
    const mask = `url("data:image/svg+xml,${encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}")`;
    return h('div', { class: `skin-card ${k.rarity}`, style: `--rar:${r.color}` },
      h('div', { class: `skin-art p-${k.pattern}`, style: `--mask:${mask}` }, trustedSvg(svg, 'gun')),
      h('small', { class: 'rar' }, r.name.toUpperCase()),
      h('b', {}, k.name), h('span', { class: 'muted' }, e.name),
      h('div', { class: 'skin-foot' }, cr(k.price), h('em', { class: 'tag' }, 'EM BREVE')));
  }

  // ----- patentes (nível, XP e como subir)

  private ranksPanel(): HTMLElement {
    const xp = loadProgress().xp, info = rankInfo(xp);
    const n = (v: number) => Math.round(v).toLocaleString('pt-BR');
    const tierName = (r: Rank) => SQUADS.find((s) => s.tier === r.tier)?.name ?? TIER_NAMES[r.tier] ?? '';
    const hero = h('div', { class: 'rank-hero' },
      trustedSvg(rankBadge(info.level, 112), 'badge big'),
      h('div', { class: 'rank-now' },
        h('small', {}, `NÍVEL ${info.level} DE ${MAX_LEVEL} · ${tierName(info.rank).toUpperCase()}`),
        h('b', {}, info.name),
        h('div', { class: 'xpbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(info.progress * 100), 'aria-label': 'Progresso até a próxima patente' },
          h('i', { style: `--x:${(info.progress * 100).toFixed(1)}%` })),
        h('p', { class: 'muted' }, info.next
          ? `${n(xp)} XP · faltam ${n(info.xpToNext)} XP para ${info.next.name}`
          : `${n(xp)} XP · você chegou na patente máxima`)),
      info.next ? h('div', { class: 'rank-next' }, h('small', {}, 'PRÓXIMA'), trustedSvg(rankBadge(info.next.level, 56), 'badge'), h('span', {}, info.next.name)) : null);
    const R = XP_RULES;
    const rules = h('div', { class: 'rank-rules' },
      h('h3', {}, 'Como ganhar XP'),
      h('ul', {},
        h('li', {}, h('b', {}, `${R.perMinute} XP`), ` por minuto jogado (conta até ${R.maxMinutes} min)`),
        h('li', {}, 'Vitória vale o tempo inteiro, empate ', h('b', {}, `${Math.round(R.factor.draw * 100)}%`), ', derrota ', h('b', {}, `${Math.round(R.factor.loss * 100)}%`)),
        h('li', {}, 'Desempenho (até ', h('b', {}, `+${R.maxBonus}`), ' por partida):',
          h('ul', {},
            h('li', {}, h('b', {}, `+${R.perKill}`), ' por abate, ', h('b', {}, `+${R.perHeadshot}`), ' extra se for na cabeça'),
            h('li', {}, h('b', {}, `+${R.perAssist}`), ' por assistência, ', h('b', {}, `+${R.perObjective}`), ' por objetivo (bomba, etc.)'),
            h('li', {}, 'Precisão: até ', h('b', {}, `+${R.maxAccuracy}`), ` (com ${R.minShotsForAccuracy}+ tiros)`),
            h('li', {}, '1º no placar ', h('b', {}, `+${R.mvp}`), ', 2º e 3º ', h('b', {}, `+${R.top3}`), ' (4+ jogadores)'))),
        h('li', {}, 'Primeira vitória do dia: tempo vale ', h('b', {}, `${R.firstWinMultiplier}x`)),
        h('li', { class: 'bad' }, 'Abandonar partida: ', h('b', {}, `−${R.leavePenalty} XP`), ' (nunca desce de patente)')),
      h('p', { class: 'muted' }, 'O XP chega quando a partida termina.'),
      h('h3', {}, 'Últimas partidas'),
      this.historyList(matchHistory(10)));
    // lista de todas as patentes, agrupadas
    const list = h('div', { class: 'rank-list', 'aria-label': 'Todas as patentes' });
    // um bloco por grupo: o título fixo (sticky) fica só dentro do próprio grupo
    let group: HTMLElement | null = null, lastTier = '';
    for (const r of RANKS) {
      if (r.tier !== lastTier) { lastTier = r.tier; group = h('div', { class: 'rank-group' }, h('h4', {}, tierName(r))); list.append(group); }
      const state = r.level < info.level ? 'done' : r.level === info.level ? 'now' : 'locked';
      group!.append(h('div', { class: `rank-row ${state}`, 'data-level': r.level },
        trustedSvg(rankBadge(r.level, 30), 'badge'),
        h('span', { class: 'rn' }, h('small', {}, String(r.level)), r.name),
        h('span', { class: 'rx' }, r.level === 1 ? 'início' : `${n(r.xp)} XP`)));
    }
    // abre a lista já mostrando a patente atual
    requestAnimationFrame(() => list.querySelector<HTMLElement>('.rank-row.now')?.scrollIntoView({ block: 'center' }));
    return this.panelShell('Patentes', [hero, h('div', { class: 'rank-body' }, rules, list)], { wide: true });
  }

  private historyList(list: HistoryEntry[]): HTMLElement {
    if (!list.length) return h('p', { class: 'muted' }, 'Nenhuma partida ainda. Jogue uma para começar a subir de patente.');
    const RES: Record<HistoryEntry['result'], string> = { win: 'Vitória', draw: 'Empate', loss: 'Derrota', leave: 'Abandonou' };
    const when = (ms: number) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return h('ol', { class: 'history' }, ...list.map((e) => {
      const perf = e.detail ? PERF_KEYS.filter((k) => e.detail!.xp.perf[k] > 0).map((k) => `${PERF_LABELS[k]} +${e.detail!.xp.perf[k]}`).join(' · ') : '';
      const st = e.detail?.stats;
      return h('li', { class: `h-${e.result}` },
        h('span', { class: 'h-res' }, RES[e.result]),
        h('span', { class: 'h-info' },
          h('small', {}, when(e.at)),
          st ? h('small', {}, `${st.kills} abates · ${st.assists} assist.${st.accuracyPct !== null ? ` · ${st.accuracyPct}% acerto` : ''}${st.place ? ` · ${st.place}º lugar` : ''}`) : null,
          perf ? h('small', { class: 'h-perf' }, perf) : null),
        h('b', { class: e.xp < 0 ? 'neg' : '' }, `${e.xp > 0 ? '+' : e.xp < 0 ? '−' : ''}${Math.abs(e.xp).toLocaleString('pt-BR')} XP`));
    }));
  }

  // ----- personagens

  private charactersPanel(): HTMLElement {
    return this.panelShell('Personagem', [h('div', { class: 'char-grid' }, ...CHARACTERS.map((c) => {
      const on = c.id === this.profile.characterId;
      return h('button', { class: `char-tile${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => this.pickCharacter(c.id), style: `--c:#${c.colors.accent.toString(16).padStart(6, '0')}` },
        h('b', {}, c.name), h('small', {}, c.role), h('i', {}, c.motto));
    })), h('p', { class: 'muted' }, 'Modelos provisórios. Visual definitivo vem depois.')], { onClose: () => this.open('none') });
  }

  // ----- configurações (as mesmas que o jogo usa)

  private settingsPanel(): HTMLElement {
    const s = this.settings;
    const changed = () => { s.preset = matchPreset(s); this.saveSettings(); };
    const name = h('input', { value: this.profile.name, maxlength: NAME_MAX, 'aria-label': 'Apelido', disabled: this.roomId !== null });
    name.addEventListener('change', async () => {
      const n = cleanName(name.value);
      if (!n) { toast('Apelido precisa ter de 3 a 16 letras ou números.', 'warn'); name.value = this.profile.name; return; }
      if (n === this.profile.name) { name.value = n; return; }
      const r = await this.session.rename(n); // o apelido é da conta: não pode repetir o de outra
      if (!r.ok) { toast(r.message, 'warn'); name.value = this.profile.name; return; }
      this.profile.name = r.account.nick; name.value = r.account.nick; this.saveProfile(); this.renderTop();
    });
    const quality = h('div', { class: 'seg' }, ...(Object.keys(PRESETS) as PresetName[]).map((p) =>
      h('button', { class: s.preset === p ? 'on' : '', 'data-focus': `preset-${p}`, 'aria-pressed': String(s.preset === p), onclick: () => {
        Object.assign(s, applyPreset(s, p)); this.saveSettings(); this.renderLayer();
      } }, p)));
    const [fovMin, fovMax] = RANGES.fov!, [sMin, sMax] = RANGES.sensitivity!;
    const fov = slider(s.fov, fovMin, fovMax, 1, (v) => `${v}°`, (v) => { s.fov = v; changed(); });
    // sensibilidade em escala 1–10 para ficar fácil de entender
    const toScale = (v: number) => Math.round((1 + ((v - sMin) / (sMax - sMin)) * 9) * 10) / 10;
    const fromScale = (x: number) => sMin + ((x - 1) / 9) * (sMax - sMin);
    const sens = slider(toScale(s.sensitivity), 1, 10, 0.1, (v) => v.toFixed(1), (v) => { s.sensitivity = fromScale(v); changed(); });
    const cine = h('input', { type: 'checkbox', checked: s.cinematic });
    cine.addEventListener('change', () => { s.cinematic = cine.checked; this.saveSettings(); });
    const out = h('button', { class: 'btn ghost small', onclick: () => {
      out.disabled = true;
      this.session.logout().catch(() => { out.disabled = false; toast('Não deu para sair agora. Tente de novo.', 'warn'); });
    } }, 'SAIR DA CONTA');
    return this.panelShell('Configurações', [h('div', { class: 'form' },
      h('div', { class: 'label' }, 'Conta', h('div', { class: 'acct' }, h('b', {}, this.profile.name),
        h('small', {}, `ID ${this.session.account.tag} · ${this.session.account.email}`),
        h('button', { class: 'link', title: 'Copiar ID para passar aos amigos', onclick: () => {
          navigator.clipboard?.writeText(this.session.account.tag).then(() => toast('ID copiado.'), () => toast(`Seu ID: ${this.session.account.tag}`));
        } }, 'Copiar meu ID'), out)),
      h('label', {}, 'Apelido', name),
      this.roomId !== null ? h('p', { class: 'muted' }, 'Saia da sala para trocar o apelido.') : null,
      h('div', { class: 'label' }, 'Qualidade gráfica', quality),
      s.preset === 'Personalizado' ? h('p', { class: 'muted' }, 'Personalizado (ajustado no painel G dentro do jogo).') : null,
      h('label', {}, 'Campo de visão', fov),
      h('label', {}, 'Sensibilidade do mouse', sens),
      h('label', {}, 'Volume da música do lobby', slider(Math.round(this.profile.music * 100), 0, 100, 1, (v) => (v ? `${v}%` : 'mudo'), (v) => { this.setMusic(v / 100); })),
      h('label', { class: 'check' }, cine, 'Visual de cinema (cor de filme, vinheta e granulado)'),
      h('p', { class: 'muted' }, 'Tudo aqui vale também dentro do jogo.'))]);
  }

  dispose(): void {
    this.clearTimers();
    this.net?.close();
    clearInterval(this.blockTimer);
    removeEventListener('keydown', this.onKey);
    removeEventListener('storage', this.onStorage);
    removeEventListener('resize', this.onResize);
    this.preview?.dispose();
    this.music.dispose();
    this.frOff();
    clearTimeout(this.frSearchTimer);
  }

  private setMusic(v: number): void {
    if (v > 0) this.lastMusic = v;
    this.profile.music = v; this.saveProfile();
    this.music.setVolume(v);
    this.renderTop();
  }
}

function speakerIcon(on: boolean): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20');
  const path = (d: string, fill: boolean) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('d', d);
    el.setAttribute('fill', fill ? 'currentColor' : 'none');
    if (!fill) { el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '2'); el.setAttribute('stroke-linecap', 'round'); }
    svg.append(el);
  };
  path('M4 9h4l5-4v14l-5-4H4z', true);
  if (on) { path('M16 9a4 4 0 0 1 0 6', false); path('M18.5 6.5a7.5 7.5 0 0 1 0 11', false); } else path('M16 9l5 6M21 9l-5 6', false);
  return svg;
}

const DICE = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm8 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm-4-4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z';
const ROOM_IDEAS = ['Só na faca', 'Bonde do Porto', 'Mira de ouro', 'Sem perdão', 'Treino pesado', 'Noite de caça', 'Último de pé', 'Fogo cruzado', 'Linha de frente', 'Vem pro x1'];

/** Ícones simples dos modos (formas próprias). */
function modeIcon(id: ModeId): SVGSVGElement {
  const d: Record<ModeId, string> = {
    tdm: 'M4 5h6v6H4zm10 8h6v6h-6zM10 8h4v2h-4zm0 6h4v2h-4z',
    bomb: 'M12 6a7 7 0 1 1-.01 0zM15 3l3 3-2 1-2-2z',
    elim: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm0 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm-1 5h2v2h-2z',
    ffa: 'M12 2l2.5 6.5L21 9l-5 4.5L17.5 21 12 17l-5.5 4L8 13.5 3 9l6.5-.5z',
  };
  return svgIcon(d[id], 'ic mode-ic');
}

const TIER_NAMES: Record<string, string> = {
  recruta: 'Recrutas', soldado: 'Soldados', cabo: 'Cabos e especialistas', sargento: 'Sargentos',
  subtenente: 'Subtenentes', oficial: 'Oficiais', general: 'Generais',
};

function slider(value: number, min: number, max: number, step: number, fmt: (v: number) => string, onInput: (v: number) => void): HTMLElement {
  const out = h('output', {}, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value });
  input.addEventListener('input', () => { const v = Number(input.value); out.textContent = fmt(v); onInput(v); });
  return h('span', { class: 'slider' }, input, out);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgIcon(d: string, cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}
const gearIcon = () => svgIcon('M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8.4 4.6-.1-2.2 2-1.6-2-3.4-2.4.9a8 8 0 0 0-1.9-1.1L15.6 3h-4l-.4 2.7a8 8 0 0 0-1.9 1.1l-2.4-.9-2 3.4 2 1.6a8 8 0 0 0 0 2.2l-2 1.6 2 3.4 2.4-.9a8 8 0 0 0 1.9 1.1l.4 2.7h4l.4-2.7a8 8 0 0 0 1.9-1.1l2.4.9 2-3.4z', 'ic');
const lockIcon = () => svgIcon('M7 10V7a5 5 0 0 1 10 0v3h1v11H6V10zm2 0h6V7a3 3 0 0 0-6 0z', 'ic lock');
