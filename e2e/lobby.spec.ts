import { test, expect } from '@playwright/test';

// Lobby no navegador: abre sem erro, cria sala, entra pela lista, salva configurações
// e o botão de iniciar leva ao jogo com mapa, modo e sala no endereço.

test('lobby: criar sala, ficar pronto e abrir o jogo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/lobby.html');
  await expect(page.locator('.stage canvas')).toBeVisible();

  // criar sala no Porto, modo Todos contra Todos, sozinho: pode iniciar na hora
  await page.getByRole('button', { name: 'CRIAR SALA' }).first().click();
  await page.getByLabel('Nome da sala').fill('<b>teste</b>');
  await page.getByRole('radio', { name: /Todos contra Todos/ }).click();
  await page.getByRole('radio', { name: /^Porto/ }).click();
  await page.getByRole('radio', { name: '8', exact: true }).click();
  await expect(page.locator('.room-preview')).toContainText('<b>teste</b>'); // prévia ao vivo, como texto
  await page.getByRole('dialog', { name: 'Criar sala' }).getByRole('button', { name: 'CRIAR SALA' }).click();
  const view = page.locator('.room-view');
  await expect(view).toBeVisible();
  await expect(view.locator('h2')).toContainText('<b>teste</b>'); // texto, não HTML
  await view.getByRole('button', { name: /INICIAR/ }).click();
  await expect(page).toHaveURL(/index\.html\?mapa=porto&modo=ffa&sala=\d+/);
  expect(errors).toEqual([]);
});

test('lobby: lista de salas e configurações salvas para o jogo', async ({ page }) => {
  await page.goto('/lobby.html');
  await page.getByRole('button', { name: 'SALAS' }).click();
  await page.getByRole('tab', { name: 'Missão Bomba' }).click();
  const rows = page.locator('.room-row:not(.head)');
  await expect(rows.first()).toBeVisible();
  for (const t of await rows.locator(':nth-child(3)').allTextContents()) expect(t).toBe('Missão Bomba');
  await page.getByRole('searchbox').fill('zzzz-nada');
  await expect(page.getByText('Nenhuma sala encontrada.')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Configurações' }).click();
  await page.getByRole('button', { name: 'Alto' }).click();
  await page.getByRole('textbox', { name: 'Apelido' }).fill('Biel');
  await page.getByRole('textbox', { name: 'Apelido' }).press('Tab');
  await page.reload();
  await expect(page.locator('.who b')).toHaveText('Biel');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sfbr-graficos-v3') ?? '{}'));
  expect(saved.preset).toBe('Alto');
  expect(saved.bloom).toBe(true);
});

test('lobby: armazém equipa arma e granada e salva na chave que o jogo vai ler', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/lobby.html');
  await page.getByRole('button', { name: 'Armazém', exact: true }).click();
  await page.getByRole('tab', { name: 'Submetralhadoras' }).click();
  await page.locator('[data-focus="gun-smg-k5"]').click();
  await page.getByRole('button', { name: 'EQUIPAR COMO PRINCIPAL' }).click();
  await page.getByRole('tab', { name: 'Granadas' }).click();
  await page.locator('[data-focus="gun-gren-smoke"]').click();
  await page.getByRole('button', { name: 'EQUIPAR NA 2', exact: true }).click();
  await page.getByRole('button', { name: 'Tirar Granada de fragmentação' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.loadout-mini b')).toHaveText('Sub K-5');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sfbr-equipamento-v1') ?? '{}'));
  expect(saved).toEqual({ primary: 'smg-k5', secondary: 'pistol', grenades: ['gren-smoke'] });
  await page.reload();
  await expect(page.locator('.loadout-mini b')).toHaveText('Sub K-5');
  expect(errors).toEqual([]);
});

test('lobby: clicar no nível abre as patentes com a patente atual em destaque', async ({ page }) => {
  await page.goto('/lobby.html');
  await page.evaluate(() => localStorage.setItem('sfbr-progresso-v1', JSON.stringify({ xp: 160000, firstWinDay: '', pending: null })));
  await page.reload();
  await page.locator('.profile').click();
  const panel = page.getByRole('dialog', { name: 'Patentes' });
  await expect(panel).toBeVisible();
  await expect(panel.locator('.rank-row.now')).toHaveAttribute('data-level', '22');
  await expect(panel.locator('.rank-row')).toHaveCount(90);
  await expect(panel.getByText('Como ganhar XP')).toBeVisible();
});

test('lobby: castigo por abandono trava JOGAR, criar e entrar em sala, com contagem', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('castigo-ok')) return;
    sessionStorage.setItem('castigo-ok', '1');
    localStorage.setItem('sfbr-progresso-v1', JSON.stringify({ xp: 0, firstWinDay: '', pending: null, history: [], leaves: [], blockedUntil: Date.now() + 4 * 60_000 }));
  });
  await page.goto('/lobby.html');
  const play = page.locator('.side-right .play, .play').first();
  await expect(play).toBeDisabled();
  await expect(play).toContainText(/castigo/i);
  await expect(play).toContainText(/^\s*[34]:\d\d/);
  await expect(page.getByRole('button', { name: 'CRIAR SALA' }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'SALAS' }).click();
  await page.locator('.room-row').first().dblclick();
  await expect(page.locator('.room-view')).toHaveCount(0);
  // acabou o castigo (em outra aba): volta ao normal sem recarregar
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('sfbr-progresso-v1')!); p.blockedUntil = 0;
    localStorage.setItem('sfbr-progresso-v1', JSON.stringify(p));
    window.dispatchEvent(new StorageEvent('storage', { key: 'sfbr-progresso-v1' }));
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /JOGAR/ })).toBeEnabled();
});
