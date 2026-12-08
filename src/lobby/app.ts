// Tela do lobby: personagem 3D no centro, menus nas laterais, botão JOGAR,
// lista de salas, escolha de mapa/modo e configurações.
// Sem servidor ainda: salas e outros jogadores são simulados (marcados no código).

import { catalogEntry, type CatalogEntry, type WeaponClass } from '../core/catalog';
import { loadLoadout, MAX_GRENADES, saveLoadout, type Loadout } from '../core/loadout';
import { MAX_LEVEL, PROGRESS_KEY, RANKS, SQUADS, XP_RULES, loadProgress, rankBadge, rankInfo, showPendingRankUp, type Rank } from '../progression';
import { applyPreset, loadSettings, matchPreset, PRESETS, RANGES, type PresetName, type Settings } from '../core/settings';
import { CHARACTERS, MAPS, MODES, MY_ID, characterById, findPlayer, createMockRooms, isFull, mapById, mapsForMode, modeById, roomCount, type GameMap, type ModeId, type Player, type Room } from './data';
import { h, toast, trustedSvg } from './dom';
import { CATEGORIES, SLOT_NAMES, equip, isEquipped, statBars, unequipGrenade, weaponsOf } from './armory';
import { gunSvg } from './gunArt';
import { gameUrl } from './launch';
import { CharacterPreview } from './preview';
import { cleanName, loadProfile, NAME_MAX, PROFILE_KEY, saveProfile, type Profile } from './profile';
import { changeRoomMap, createRoom, filterRooms, joinRoom, leaveAll, quickMatch, ROOM_NAME_MAX, setReady, type RoomFilter } from './rooms';
import { mapThumbSvg } from './thumbs';

/** Mesma chave que o jogo usa (src/main.ts). Se o jogo mudar a versão, mude aqui também. */
export const GAME_SETTINGS_KEY = 'sfbr-graficos-v3';

type Panel = 'none' | 'maps' | 'rooms' | 'create' | 'settings' | 'characters' | 'armory' | 'ranks';
/** painéis que deixam o personagem à vista (o 3D continua desenhando) */
const SIDE_PANELS: readonly Panel[] = ['characters', 'armory'];

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, v: string): void { try { localStorage.setItem(key, v); } catch { /* modo privado: segue sem salvar */ } }

export class Lobby {
  private profile: Profile = loadProfile(read(PROFILE_KEY));
  private settings: Settings = loadSettings(read(GAME_SETTINGS_KEY));
  private rooms: Room[] = createMockRooms();
  private roomId: number | null = null;
  private panel: Panel = 'none';
  private filter: RoomFilter = { mode: 'all', hideFull: false, query: '' };
  private selectedRoom: number | null = null;
  private timers: number[] = []; // jogadores simulados ficando prontos
  private startTimer = 0; // dono simulado iniciando a partida
  private preview: CharacterPreview | null = null;
  private loadout: Loadout = loadLoadout();
  /** grenadeSlot: espaço de granada escolhido na faixa de cima, ou -1 (automático: primeiro vazio) */
  /** lastClick: última arma clicada pelo jogador (o 2º clique nela equipa; a escolhida automaticamente não) */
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

  constructor(root: HTMLElement) {
    root.classList.add('lobby');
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
    addEventListener('storage', this.onStorage);
  }

  // ---------- atalhos de estado

  private character() { return characterById(this.profile.characterId) ?? CHARACTERS[0]; }
  private me(): Player { return { id: MY_ID, name: this.profile.name, level: rankInfo(loadProgress().xp).level, ready: false }; }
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
    this.renderTop();
    if (this.panel === 'ranks') this.renderLayer();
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
      h('div', { class: 'coins', title: 'Moedas (exemplo)' }, h('span', { class: 'coin' }), p.coins.toLocaleString('pt-BR')),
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
      soon('Missões'), soon('Amigos'),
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
        h('button', { class: 'btn ghost', onclick: () => this.openCreate() }, 'CRIAR SALA')),
      this.loadoutStrip(),
      h('button', { class: 'play', onclick: () => this.quickPlay() }, h('b', {}, 'JOGAR'), h('small', {}, 'partida rápida')),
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
    this.el.charName.replaceChildren(h('b', {}, c.name), h('small', {}, c.role.toUpperCase()));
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
    this.preview?.setShift(side ? 0.13 : 0);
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
    const blocked = r.playing || isFull(r);
    return h('div', { class: 'room-detail' },
      trustedSvg(mapThumbSvg(map), 'thumb'),
      h('h3', {}, r.name),
      h('p', { class: 'muted' }, `Sala ${r.id} · ${modeById(r.mode)!.name} · ${map.name}`),
      h('p', {}, `${roomCount(r)} de ${r.maxPlayers} jogadores · dono: `, h('b', {}, findPlayer(r, r.host)?.name ?? '—')),
      r.locked ? pass : null,
      h('button', { class: 'btn', disabled: blocked, onclick: () => this.tryJoin(r.id, pass.value) }, r.playing ? 'EM JOGO' : isFull(r) ? 'SALA CHEIA' : 'ENTRAR'));
  }

  private refreshRooms(): void {
    // simulado: gera outra lista; a sala em que o jogador está (se houver) continua
    const mine = this.myRoom();
    this.rooms = [...(mine ? [mine] : []), ...createMockRooms((Date.now() & 0xffff) + 1).filter((r) => !mine || r.id !== mine.id)];
    this.selectedRoom = null; // os números agora são de outras salas
    this.renderLayer();
    toast('Lista de salas atualizada.');
  }

  private tryJoin(id: number, password: string): void {
    const res = joinRoom(this.rooms, id, this.me(), password);
    if (!res.ok) { toast(res.reason, 'warn'); return; }
    this.enterRoom(res.rooms, res.room);
  }

  // ----- criar sala

  private openCreate(): void { this.open('create'); }

  private createPanel(): HTMLElement {
    const name = h('input', { value: `Sala do ${this.profile.name}`.slice(0, ROOM_NAME_MAX), maxlength: ROOM_NAME_MAX, autofocus: true, 'aria-label': 'Nome da sala' });
    const mode = h('select', { 'aria-label': 'Modo' }, ...MODES.map((m) => h('option', { value: m.id, selected: m.id === this.profile.mode }, m.name)));
    const map = h('select', { 'aria-label': 'Mapa' });
    const size = h('select', { 'aria-label': 'Jogadores' });
    const pass = h('input', { type: 'password', maxlength: 20, placeholder: 'Opcional', 'aria-label': 'Senha' });
    const fill = () => {
      const m = mode.value as ModeId, keepMap = map.value || this.profile.mapId;
      const maps = mapsForMode(m);
      map.replaceChildren(...maps.map((x) => h('option', { value: x.id, selected: x.id === keepMap }, x.playable ? x.name : `${x.name} (em construção)`)));
      const sizes = modeById(m)!.sizes;
      size.replaceChildren(...sizes.map((n) => h('option', { value: n, selected: n === 8 }, modeById(m)!.teams ? `${n} (${n / 2} x ${n / 2})` : String(n))));
    };
    mode.addEventListener('change', fill);
    fill();
    const form = h('form', { class: 'form' },
      h('label', {}, 'Nome da sala', name),
      h('label', {}, 'Modo', mode),
      h('label', {}, 'Mapa', map),
      h('label', {}, 'Jogadores', size),
      h('label', {}, 'Senha', pass),
      h('div', { class: 'row2' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => this.open('rooms') }, 'VOLTAR'),
        h('button', { type: 'submit', class: 'btn' }, 'CRIAR')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const res = createRoom(this.rooms, { name: name.value, mode: mode.value as ModeId, mapId: map.value, maxPlayers: Number(size.value), password: pass.value }, this.me());
      if (!res.ok) { toast(res.reason, 'warn'); return; }
      this.enterRoom(res.rooms, res.room);
    });
    return this.panelShell('Criar sala', [form], { onClose: () => this.open('rooms') });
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
    const others = [...room.teamA, ...room.teamB].filter((p) => !p.ready && p.id !== MY_ID && p.id !== room.host);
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
    this.rooms = leaveAll(this.rooms, MY_ID);
    this.roomId = null;
    this.open('rooms');
  }

  private roomView(r: Room): HTMLElement {
    const map = mapById(r.mapId)!, mode = modeById(r.mode)!;
    const meP = findPlayer(r, MY_ID);
    const host = r.host === MY_ID;
    const allReady = everyoneReady(r);
    const slots = mode.teams ? r.maxPlayers / 2 : r.maxPlayers;
    const team = (label: string, list: Player[], cls: string) => h('div', { class: `team ${cls}` },
      h('h3', {}, label),
      ...Array.from({ length: slots }, (_, i) => {
        const p = list[i];
        if (!p) return h('div', { class: 'slot empty' }, 'vaga livre');
        return h('div', { class: `slot${p.id === MY_ID ? ' me' : ''}` },
          h('span', { class: 'lv', title: `Nível ${p.level}` }, trustedSvg(rankBadge(p.level, 20), 'badge')),
          h('span', { class: 'pn' }, p.name),
          p.id === r.host ? h('em', { class: 'tag host' }, 'DONO') : h('em', { class: `tag ${p.ready ? 'ok' : ''}` }, p.ready ? 'PRONTO' : 'ESPERANDO'));
      }));
    const mapSelect = h('select', { 'aria-label': 'Trocar mapa da sala', disabled: !host },
      ...mapsForMode(r.mode).map((m) => h('option', { value: m.id, selected: m.id === r.mapId }, m.playable ? m.name : `${m.name} (em construção)`)));
    mapSelect.addEventListener('change', () => { this.rooms = changeRoomMap(this.rooms, r.id, mapSelect.value, MY_ID); this.renderLayer(); });
    const action = host
      ? h('button', { class: 'play small', 'data-focus': 'start', disabled: !allReady, title: allReady ? '' : 'Esperando todos ficarem prontos', onclick: () => this.launch(r) }, h('b', {}, 'INICIAR'), h('small', {}, allReady ? 'todos prontos' : 'esperando jogadores'))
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
    const ready = !findPlayer(r, MY_ID)?.ready;
    this.rooms = setReady(this.rooms, r.id, MY_ID, ready);
    clearTimeout(this.startTimer);
    this.startTimer = 0;
    this.renderLayer();
    if (!ready) return;
    const map = mapById(r.mapId)!;
    if (!map.playable) {
      // SIMULADO: o dono não consegue iniciar num mapa em construção; avisa e desfaz o pronto
      toast(`${map.name} ainda está em construção. Escolha uma sala no Porto ou crie a sua.`, 'warn');
      this.rooms = setReady(this.rooms, r.id, MY_ID, false);
      this.renderLayer();
      return;
    }
    this.armSimulatedStart(r.id);
  }

  /** SIMULADO: o dono inicia uns segundos depois de todos estarem prontos (confere de novo a cada segundo). */
  private armSimulatedStart(roomId: number, delay = 3000): void {
    this.startTimer = window.setTimeout(() => {
      const room = this.myRoom();
      if (!room || room.id !== roomId || !findPlayer(room, MY_ID)?.ready) return;
      if (!everyoneReady(room)) { this.armSimulatedStart(roomId, 1000); return; }
      toast('O dono da sala iniciou a partida.');
      this.launch(room);
    }, delay);
  }

  private quickPlay(): void {
    const room = quickMatch(this.rooms, this.profile.mode, this.profile.mapId);
    if (room) { this.tryJoin(room.id, ''); return; }
    // nenhuma sala aberta: cria uma com as escolhas atuais
    const mode = modeById(this.profile.mode)!;
    const res = createRoom(this.rooms, { name: 'Partida rápida', mode: mode.id, mapId: this.profile.mapId, maxPlayers: mode.sizes[1] ?? mode.sizes[0], password: '' }, this.me());
    if (res.ok) this.enterRoom(res.rooms, res.room);
  }

  private launch(r: Room): void {
    const map = mapById(r.mapId)!;
    if (!map.playable) { toast(`${map.name} ainda está em construção. Troque para o Porto para jogar.`, 'warn'); return; }
    this.clearTimers();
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
      trustedSvg(gunSvg(p), 'gun'),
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
          id ? trustedSvg(gunSvg(catalogEntry(id)!), 'gun') : h('span', { class: 'gun empty' }, 'vazio'),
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
      trustedSvg(gunSvg(e), 'gun'),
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
      trustedSvg(gunSvg(e), 'gun big'),
      h('h3', {}, e.name),
      h('p', { class: 'muted' }, e.blurb),
      h('div', { class: 'stats' }, ...statBars(e).map((b) =>
        h('div', { class: 'stat' }, h('span', {}, b.label), h('i', { style: `--x:${Math.round(b.value * 100)}%` }), h('output', {}, b.text)))),
      actions,
      e.slot === 'primary' ? h('p', { class: 'muted' }, 'A arma principal aparece na mão do seu personagem.') : null,
      // honesto: o jogo ainda não usa o catálogo novo (a parte do jogo está fazendo isso)
      h('p', { class: 'muted' }, 'Clique de novo numa arma para equipar. As armas novas entram na partida na próxima atualização do jogo.'));
  }

  private equipSelected(e: CatalogEntry, grenadeIndex?: number): void {
    const want = grenadeIndex ?? (this.armory.grenadeSlot >= 0 ? this.armory.grenadeSlot : undefined);
    const idx = e.slot === 'grenade' && want !== undefined ? Math.min(want, this.loadout.grenades.length, MAX_GRENADES - 1) : undefined;
    this.setLoadout(equip(this.loadout, e.id, idx));
    toast(`${e.name} equipada.`);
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
        h('li', {}, h('b', {}, `+${R.perKill}`), ' por abate e ', h('b', {}, `+${R.perObjective}`), ` por objetivo (bomba, etc.), até +${R.maxBonus} por partida`),
        h('li', {}, 'Primeira vitória do dia: tempo vale ', h('b', {}, `${R.firstWinMultiplier}x`)),
        h('li', { class: 'bad' }, 'Abandonar partida: ', h('b', {}, `−${R.leavePenalty} XP`), ' (nunca desce de patente)')),
      h('p', { class: 'muted' }, 'O XP chega quando a partida termina. Por enquanto o jogo ainda não conta as partidas (vem na próxima atualização).'));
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

  // ----- personagens

  private charactersPanel(): HTMLElement {
    return this.panelShell('Personagem', [h('div', { class: 'char-grid' }, ...CHARACTERS.map((c) => {
      const on = c.id === this.profile.characterId;
      return h('button', { class: `char-tile${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => this.pickCharacter(c.id), style: `--c:#${c.colors.accent.toString(16).padStart(6, '0')}` },
        h('b', {}, c.name), h('small', {}, c.role));
    })), h('p', { class: 'muted' }, 'Modelos provisórios. Visual definitivo vem depois.')], { onClose: () => this.open('none') });
  }

  // ----- configurações (as mesmas que o jogo usa)

  private settingsPanel(): HTMLElement {
    const s = this.settings;
    const changed = () => { s.preset = matchPreset(s); this.saveSettings(); };
    const name = h('input', { value: this.profile.name, maxlength: NAME_MAX, 'aria-label': 'Apelido', disabled: this.roomId !== null });
    name.addEventListener('change', () => {
      const n = cleanName(name.value);
      if (!n) { toast('Apelido precisa ter de 3 a 16 letras ou números.', 'warn'); name.value = this.profile.name; return; }
      this.profile.name = n; this.saveProfile(); this.renderTop();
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
    return this.panelShell('Configurações', [h('div', { class: 'form' },
      h('label', {}, 'Apelido', name),
      this.roomId !== null ? h('p', { class: 'muted' }, 'Saia da sala para trocar o apelido.') : null,
      h('div', { class: 'label' }, 'Qualidade gráfica', quality),
      s.preset === 'Personalizado' ? h('p', { class: 'muted' }, 'Personalizado (ajustado no painel G dentro do jogo).') : null,
      h('label', {}, 'Campo de visão', fov),
      h('label', {}, 'Sensibilidade do mouse', sens),
      h('label', { class: 'check' }, cine, 'Visual de cinema (cor de filme, vinheta e granulado)'),
      h('p', { class: 'muted' }, 'Tudo aqui vale também dentro do jogo.'))]);
  }

  dispose(): void {
    this.clearTimers();
    removeEventListener('keydown', this.onKey);
    removeEventListener('storage', this.onStorage);
    this.preview?.dispose();
  }
}

const TIER_NAMES: Record<string, string> = {
  recruta: 'Recrutas', soldado: 'Soldados', cabo: 'Cabos e especialistas', sargento: 'Sargentos',
  subtenente: 'Subtenentes', oficial: 'Oficiais', general: 'Generais',
};

/** Todos prontos (o dono não precisa marcar). */
function everyoneReady(r: Room): boolean {
  return [...r.teamA, ...r.teamB].every((p) => p.ready || p.id === r.host);
}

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
