import { test, expect } from '@playwright/test';

// Página das patentes: mostra as 90, vitória dá XP e sobe de patente, abandono tira XP.
// A página só existe no build feito com SFBR_DEMO=1 (ela tem botões de teste que mexem no XP).

test('patentes: vitória sobe de patente e abandono tira XP', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/patentes.html');
  test.skip(await page.locator('#patentes').count() === 0, 'build sem SFBR_DEMO=1: página de patentes não incluída');
  await page.evaluate(() => localStorage.removeItem('sfbr-progresso-v1'));
  await page.reload();
  await expect(page.locator('.cell')).toHaveCount(90);
  await expect(page.locator('.rank-name')).toHaveText('Novato');

  await page.getByRole('button', { name: 'Vitória' }).click(); // 15 min, 8 abates, 3 na cabeça, 35% precisão, 2º lugar, 1ª do dia: 1980 XP
  const dlg = page.getByRole('dialog', { name: 'Nova patente' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Recruta de 2ª Classe');
  await expect(dlg).toContainText('+1.980 XP');
  await expect(dlg).toContainText('tiros na cabeça 15');
  await expect(dlg).toContainText('posição no placar 50');
  await page.keyboard.press('Enter');
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('.rank-name')).toHaveText('Recruta de 2ª Classe');

  await page.getByRole('button', { name: 'Abandonar partida' }).click();
  const st = page.locator('.sfbr-rk-veil.small');
  await expect(st).toContainText('PARTIDA ABANDONADA');
  await expect(st).toContainText('−450 XP');
  await expect(st).toContainText('Desta vez passa'); // 1º abandono: só aviso
  await expect(page.getByRole('button', { name: 'Vitória' })).toBeEnabled();
  await expect(page.locator('.rank-name')).toHaveText('Recruta de 2ª Classe'); // não cai
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sfbr-progresso-v1')!).xp)).toBe(1530);
  await page.keyboard.press('Escape'); // o aviso pequeno não segura o teclado
  await expect(st).toHaveCount(1);
  // duas subidas seguidas: só uma tela aberta por vez
  await page.getByRole('button', { name: '+500.000 XP (teste)' }).click();
  await page.getByRole('button', { name: '+500.000 XP (teste)' }).click({ force: true }).catch(() => {});
  await expect(page.locator('.sfbr-rk-veil')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.sfbr-rk-veil')).toHaveCount(0);
  // 2º abandono: castigo de 5 minutos, botões de partida travados com contagem
  await page.getByRole('button', { name: 'Abandonar partida' }).click();
  await expect(page.locator('.sfbr-rk-veil.small')).toContainText('Castigo: 5 minutos');
  await expect(page.locator('.block')).toContainText(/em [45]:\d\d/);
  await expect(page.getByRole('button', { name: 'Vitória' })).toBeDisabled();
  await page.reload(); // castigo continua depois de recarregar
  await expect(page.getByRole('button', { name: 'Vitória' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/patentes.png', fullPage: true });
  expect(errors).toEqual([]);
});
