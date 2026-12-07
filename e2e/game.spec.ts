import { test, expect, type Page } from '@playwright/test';

// Testes no navegador de verdade: o jogo abre, renderiza, anda, atira e
// não vaza memória da placa de vídeo.

type Game = {
  physics: { player: { feet: { x: number; y: number; z: number } } };
  weapon: { state: { ammo: number; reserve: number }; decalCount: number; shotsFired: number };
  gfx: { info: { memory: { geometries: number; textures: number }; programs: unknown[] | null; render: { calls: number } } };
  keys: Set<string>;
};

async function start(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#play')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#play').click();
  await expect(page.locator('body')).toHaveClass(/playing/);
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

test('trocar qualidade não quebra nem vaza memória', async ({ page }) => {
  const errors = await start(page);
  await page.keyboard.press('Escape');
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
