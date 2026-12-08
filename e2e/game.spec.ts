import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

// Testes no navegador de verdade: o jogo abre, renderiza, anda, atira e
// não vaza memória da placa de vídeo.

type Game = {
  physics: { player: { feet: { x: number; y: number; z: number } } };
  weapon: { state: { ammo: number; reserve: number }; decalCount: number; shotsFired: number };
  gfx: { info: { memory: { geometries: number; textures: number }; programs: unknown[] | null; render: { calls: number } } };
  keys: Set<string>;
};

/** equipamento do Armazém (o jogo lê ao abrir) */
async function equip(page: Page, l: { primary: string; secondary: string; grenades: string[] }) {
  await page.addInitScript((v) => localStorage.setItem('sfbr-equipamento-v1', v), JSON.stringify(l));
}

async function start(page: Page, url = '/?bots=0') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await expect(page.locator('#play')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#play').click();
  await expect(page.locator('body')).toHaveClass(/playing/);
  // leva o mouse ao centro já aqui: com a trava do mouse, esse movimento vira giro
  // da câmera e estragaria a mira que os testes ajustam depois
  await page.mouse.move(640, 360);
  return errors;
}

/** Atira com o mouse (trava do mouse) e com F (modo sem trava). */
async function fire(page: Page, ms: number) {
  await page.mouse.move(640, 360);
  await page.mouse.down(); await page.keyboard.down('KeyF');
  await page.waitForTimeout(ms);
  await page.mouse.up(); await page.keyboard.up('KeyF');
}

const game = <T>(page: Page, fn: (g: Game) => T) =>
  page.evaluate(`(${fn.toString()})(window.__sfbr)`) as Promise<T>;

test('abre, renderiza e não tem erros no console', async ({ page }) => {
  const errors = await start(page);
  await page.waitForTimeout(1500);
  const calls = await game(page, (g) => g.gfx.info.render.calls);
  expect(calls).toBeGreaterThan(5);
  expect(calls).toBeLessThan(150);
  // a imagem não pode estar toda preta
  const shot = await page.screenshot();
  expect(shot.byteLength).toBeGreaterThan(20_000);
  await page.screenshot({ path: 'test-results/porto.png' });
  expect(errors).toEqual([]);
});

test('o jogador anda com W', async ({ page }) => {
  await start(page);
  const z0 = await game(page, (g) => g.physics.player.feet.z);
  await page.keyboard.down('KeyW');
  // o navegador de teste não tem placa de vídeo (poucos FPS), por isso a margem
  await expect.poll(() => game(page, (g) => g.physics.player.feet.z), { timeout: 15_000 }).toBeLessThan(z0 - 1);
  await page.keyboard.up('KeyW');
});

test('atirar gasta munição, deixa marcas limitadas e não vaza memória', async ({ page }) => {
  await start(page);
  await page.evaluate('window.__sfbr.setLook(0, 0)'); // olhando para o armazém
  await fire(page, 2500);
  const s = await game(page, (g) => ({ ammo: g.weapon.state.ammo, decals: g.weapon.decalCount, shots: g.weapon.shotsFired }));
  expect(s.shots).toBeGreaterThan(2);
  expect(s.ammo).toBe(30 - s.shots);
  expect(s.decals).toBeGreaterThan(0);
  // segura o gatilho bastante (várias recargas). Cada rajada começa olhando para o mesmo
  // lugar: assim tudo que aparece na tela já foi carregado na 1ª rodada e comparamos
  // a 2ª com a 4ª (crescer = vazamento).
  type Mem = { geometries: number; textures: number; programs: number; decals: number };
  const snaps: Mem[] = [];
  for (let i = 0; i < 4; i++) {
    await page.evaluate('window.__sfbr.setLook(0, 0)');
    await fire(page, 3200);
    await page.keyboard.press('KeyR'); await page.waitForTimeout(1800);
    snaps.push(await game(page, (g) => ({ ...g.gfx.info.memory, programs: g.gfx.info.programs?.length ?? 0, decals: g.weapon.decalCount })));
  }
  const [before, after] = [snaps[1], snaps[3]];
  expect(after.decals).toBeLessThanOrEqual(128);
  expect(after.geometries).toBe(before.geometries);
  expect(after.textures).toBe(before.textures);
  expect(after.programs).toBe(before.programs);
});

test('começa com o equipamento do Armazém e troca com 1/2/3 e Q', async ({ page }) => {
  await equip(page, { primary: 'smg-k5', secondary: 'pistol-d50', grenades: ['gren-smoke', 'gren-flash'] });
  const errors = await start(page);
  const cur = () => game(page, (g) => (g.weapon as unknown as { current: string }).current);
  expect(await cur()).toBe('smg-k5');
  await expect(page.locator('#weapon-name')).toHaveText('Sub K-5');
  await page.keyboard.press('Digit2');
  await expect.poll(cur, { timeout: 15_000 }).toBe('pistol-d50');
  await page.keyboard.press('Digit3');
  await expect.poll(cur, { timeout: 15_000 }).toBe('gren-smoke');
  await page.keyboard.press('Digit3'); // de novo: outro tipo de granada
  await expect.poll(cur, { timeout: 15_000 }).toBe('gren-flash');
  await page.keyboard.press('KeyQ');
  await expect.poll(cur, { timeout: 15_000 }).toBe('gren-smoke');
  await page.keyboard.press('Digit1');
  await expect.poll(cur, { timeout: 15_000 }).toBe('smg-k5');
  expect(errors).toEqual([]);
});

test('granada: segura e solta lança, estoura e acaba; volta para a arma', async ({ page }) => {
  await equip(page, { primary: 'rifle', secondary: 'pistol', grenades: ['gren-frag'] });
  const errors = await start(page);
  await page.evaluate('window.__sfbr.setLook(0, -0.2)');
  await page.keyboard.press('Digit3');
  await expect.poll(() => game(page, (g) => (g.weapon as unknown as { current: string }).current), { timeout: 15_000 }).toBe('gren-frag');
  await page.waitForTimeout(800);
  await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up();
  await expect.poll(() => page.evaluate('window.__sfbr.grenadeSim.live.length'), { timeout: 15_000 }).toBe(1);
  // estourou (pavio de 2,5 s) e a mão voltou para o fuzil
  await expect.poll(() => page.evaluate('window.__sfbr.grenadeSim.live.length'), { timeout: 30_000 }).toBe(0);
  await expect.poll(() => game(page, (g) => (g.weapon as unknown as { current: string }).current), { timeout: 15_000 }).toBe('rifle');
  expect(await page.evaluate('window.__sfbr.weapon.grenades.length')).toBe(0);
  expect(errors).toEqual([]);
});

test('precisão: botão direito abre a luneta e aproxima', async ({ page }) => {
  await equip(page, { primary: 'sniper-p338', secondary: 'pistol', grenades: [] });
  const errors = await start(page);
  await page.mouse.down({ button: 'right' });
  await expect(page.locator('body')).toHaveClass(/scoped/, { timeout: 15_000 });
  await expect.poll(() => page.evaluate('window.__sfbr.gfx.camera.fov') as Promise<number>, { timeout: 15_000 }).toBeLessThan(30);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('body')).not.toHaveClass(/scoped/, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('tiro de escopeta quebra a caixa mais próxima', async ({ page }) => {
  await equip(page, { primary: 'shotgun', secondary: 'pistol', grenades: [] });
  const errors = await start(page);
  // mira na caixa mais próxima e troca para a escopeta
  const before = await page.evaluate(`(() => {
    const g = window.__sfbr, c = g.gfx.camera.position;
    const crates = g.level.props.crates;
    let best = null, bd = 1e9;
    for (const b of crates) { const d = b.distanceToPoint(c); if (d > 2.5 && d < bd) { bd = d; best = b; } }
    window.__target = best;
    const t = best.getCenter(c.clone());
    g.setLook(Math.atan2(-(t.x - c.x), -(t.z - c.z)), Math.atan2(t.y - c.y, Math.hypot(t.x - c.x, t.z - c.z)));
    return g.level.colliders.length;
  })()`) as number;
  await expect.poll(() => game(page, (g) => (g.weapon as unknown as { current: string }).current), { timeout: 15_000 }).toBe('shotgun');
  await page.waitForTimeout(800);
  await fire(page, 300);
  await expect.poll(() => page.evaluate('window.__sfbr.destructibles.has(window.__target)'), { timeout: 15_000 }).toBe(false);
  expect(await page.evaluate('window.__sfbr.level.colliders.length')).toBe(before - 1);
  expect(errors).toEqual([]);
});

test('bots: acertar um bot de perto elimina e ele volta 30 s depois', async ({ page }) => {
  const errors = await start(page, '/');
  // coloca o bot Alfa parado bem na frente do jogador e mira no peito
  await page.evaluate(`(() => {
    const g = window.__sfbr, p = g.physics.player.feet, bot = g.combat.bots[0];
    g.combat.bots[1].damage(1000); // o outro fica fora (morto) durante o teste
    g.combat.playerHealth.hp = 1e6; // o jogador não morre no meio do teste
    // ponto livre do mapa a uns 6 m do jogador
    const spot = [...g.combat.waypoints].sort((a, b) => Math.abs(a.distanceTo(p) - 6) - Math.abs(b.distanceTo(p) - 6))[0];
    bot.body.feet.copy(spot); bot.body.prevFeet.copy(spot);
    // o bot se mexe (anda de lado): a mira acompanha o peito dele a cada quadro
    const aim = () => {
      const c = g.gfx.camera.position, t = bot.body.feet;
      g.setLook(Math.atan2(-(t.x - c.x), -(t.z - c.z)), Math.atan2(t.y + 1.15 - c.y, Math.hypot(t.x - c.x, t.z - c.z)));
      if (bot.alive) requestAnimationFrame(aim);
    };
    aim();
  })()`);
  // segura o gatilho até ele cair (com poucos FPS o coice tira vários tiros do peito)
  await page.mouse.down(); await page.keyboard.down('KeyF');
  await expect.poll(() => page.evaluate('window.__sfbr.combat.kills'), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  await page.mouse.up(); await page.keyboard.up('KeyF');
  await expect.poll(() => page.evaluate('window.__sfbr.combat.kills'), { timeout: 1_000 }).toBeGreaterThanOrEqual(1);
  expect(await page.evaluate('window.__sfbr.combat.bots[0].respawnIn')).toBeGreaterThan(20);
  await expect(page.locator('#kills')).not.toHaveText('0');
  // locutor: o primeiro abate da partida aparece na tela
  await expect(page.locator('#callout')).toHaveText(/Primeiro abate|Na cabeça/);
  expect(errors).toEqual([]);
});

test('trocar qualidade não quebra nem vaza memória', async ({ page }) => {
  const errors = await start(page);
  // pausa (no navegador de teste o Esc não solta o mouse) e abre Configurações
  await page.evaluate('document.exitPointerLock()');
  await page.getByRole('button', { name: /Configurações/ }).click();
  const cycle = async () => {
    for (const preset of ['Baixo', 'Ultra', 'Médio', 'Alto', 'Ultra']) {
      await page.locator('#gui select').first().selectOption(preset);
      await page.waitForTimeout(400);
    }
    return game(page, (g) => ({ ...g.gfx.info.memory, programs: g.gfx.info.programs?.length ?? 0 }));
  };
  // efeitos alocam memória na primeira vez que ligam; trocar de novo não pode crescer
  const first = await cycle();
  const second = await cycle();
  expect(second).toEqual(first);
  expect(errors).toEqual([]);
});

test('casinha no topo: some na partida, aparece no Esc e volta ao lobby dando o XP do treino', async ({ page }) => {
  const errors = await start(page, '/');
  // durante a partida a casinha some (pedido do jogador); aparece com o menu (Esc)
  await expect(page.locator('#home')).toBeHidden();
  await page.evaluate(`(() => { const c = window.__sfbr.combat; c.kills = 2; })()`);
  // Esc solta o mouse no navegador de verdade; no de teste é preciso pedir
  await page.evaluate('document.exitPointerLock()');
  await expect(page.locator('#home')).toBeVisible();
  await page.locator('#home').click({ timeout: 10_000 });
  await expect(page).toHaveURL(/lobby\.html/);
  const xp = await page.evaluate(`JSON.parse(localStorage.getItem('sfbr-progresso-v1') || '{}').xp`);
  expect(xp).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('menu: Jogar, Controles, Configurações e Escolher time', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?bots=0');
  await expect(page.locator('#play')).toBeEnabled({ timeout: 60_000 });
  const names = await page.locator('.menu-list button').allInnerTexts();
  expect(names.map((n) => n.replace(/\s*(Falcões|Serpentes)$/, '').trim())).toEqual(['Jogar', 'Controles', 'Configurações', 'Escolher time']);
  await expect(page.locator('#gui')).toBeHidden();
  await page.getByRole('button', { name: /Controles/ }).click();
  await expect(page.locator('#panel-controls')).toBeVisible();
  await page.getByRole('button', { name: /Configurações/ }).click();
  await expect(page.locator('#panel-controls')).toBeHidden();
  await expect(page.locator('#gui')).toBeVisible();
  await page.getByRole('button', { name: /Escolher time/ }).click();
  await page.getByRole('radio', { name: /Serpentes/ }).click();
  await expect(page.locator('#team-now')).toHaveText('Serpentes');
  await page.reload();
  await expect(page.locator('#team-now')).toHaveText('Serpentes', { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('sons gravados carregam e tocam sem erro (tiro, explosão, de longe)', async ({ page }) => {
  const errors = await start(page);
  // todos os grupos de som gravado decodificados no navegador
  await expect.poll(() => page.evaluate(() => {
    const s = (window as unknown as { __sfbrSfx: { has(k: string): boolean } }).__sfbrSfx;
    return ['pistol', 'heavy-pistol', 'smg', 'rifle', 'mg', 'shotgun', 'sniper', 'far-light', 'far-heavy', 'explosion', 'explosion-far'].filter((k) => !s.has(k));
  }), { timeout: 20_000 }).toEqual([]);
  await fire(page, 600);
  await page.evaluate(() => {
    const w = window as unknown as { __sfbrSfx: { shot(id: string, d?: number, p?: unknown): void; explosion(d: number, p?: unknown): void; whiz(n: number, p?: unknown): void }; __sfbr: { gfx: { camera: { position: { clone(): { x: number } } } } } };
    const sfx = w.__sfbrSfx, gfx = w.__sfbr.gfx;
    const far = gfx.camera.position.clone(); far.x += 80;
    for (const id of ['pistol', 'heavy-pistol', 'smg', 'rifle', 'mg', 'shotgun', 'shotgun-auto', 'sniper', 'suppressed']) { sfx.shot(id); sfx.shot(id, 12, far); sfx.shot(id, 80, far); }
    sfx.explosion(4, far); sfx.explosion(70, far); sfx.whiz(0.5, far);
  });
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});

for (const map of ['vila-aurora', 'usina-7', 'mercado', 'telhado']) {
  test(`mapa ${map}: abre pelo endereço do lobby, renderiza e não tem erros`, async ({ page }) => {
    const errors = await start(page, `/?mapa=${map}&bots=0`);
    await page.waitForTimeout(1500);
    const info = await game(page, (g) => ({ calls: g.gfx.info.render.calls, id: (g as unknown as { level: { id: string } }).level.id }));
    expect(info.id).toBe(map);
    expect(info.calls).toBeGreaterThan(5);
    expect(info.calls).toBeLessThan(150);
    await page.screenshot({ path: `test-results/${map}.png` });
    expect(errors).toEqual([]);
  });
}

test('mini mapa: aparece no HUD e mostra o bot quando ele atira', async ({ page }) => {
  const errors = await start(page, '/');
  await expect(page.locator('#minimap')).toBeVisible();
  const box = await page.locator('#minimap').boundingBox();
  expect(box!.width).toBeGreaterThan(100);
  // o bot atira (mesmo caminho do tiro de verdade): o ponto dele entra no radar
  await page.evaluate(`(() => {
    const g = window.__sfbr, b = g.combat.bots[0];
    g.combat.playerHealth.hp = 1e6;
    const from = b.body.feet.clone().setY(b.body.feet.y + 1.5);
    g.combat.botShot(b, from, from.clone().negate().normalize(), false, 0);
    for (const o of g.combat.bots) o.damage(1000); // ninguém mais atira: o ponto tem que sumir sozinho
  })()`);
  expect(await page.evaluate('window.__sfbr.minimap.pings.map((p) => p.key)')).toContain(await page.evaluate('window.__sfbr.combat.bots[0].name'));
  // depois de ~3 s o ponto some
  await expect.poll(() => page.evaluate('window.__sfbr.minimap.pings.length'), { timeout: 10_000 }).toBe(0);
  expect(errors).toEqual([]);
});
