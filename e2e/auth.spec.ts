import { test, expect } from '@playwright/test';

// Conta: criar conta, sair, entrar de novo, "lembrar login" e o jogo sem login volta para o lobby.

test('conta: cadastro, sair, entrar com o apelido e lembrar login', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/lobby.html');
  // abertura com o nome do jogo; clique pula
  await expect(page.getByRole('img', { name: 'Strike Force BR' })).toBeVisible();
  await page.getByRole('img', { name: 'Strike Force BR' }).click();
  await expect(page.locator('.intro')).toHaveCount(0);
  // navegador sem contas: abre direto em "Criar conta"
  await expect(page.getByRole('tab', { name: 'Criar conta' })).toHaveAttribute('aria-selected', 'true');
  const form = page.getByRole('form', { name: 'Criar conta' });
  await form.getByLabel('E-mail').fill('biel@exemplo.com');
  await form.getByLabel('Apelido (nick)').fill('Biel');
  await form.getByLabel(/^Senha/).fill('segredo1');
  await form.getByLabel('Confirmar senha').fill('outra-senha');
  await form.getByRole('button', { name: 'CRIAR CONTA' }).click();
  await expect(form.getByText('As duas senhas não são iguais.')).toBeVisible();
  await form.getByLabel('Confirmar senha').fill('segredo1');
  await form.getByRole('button', { name: 'CRIAR CONTA' }).click();
  await expect(page.locator('.who b')).toHaveText('Biel');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('segredo1');

  // sair da conta: volta para a tela de login
  await page.getByRole('button', { name: 'Configurações' }).click();
  await expect(page.locator('.acct small')).toHaveText(/^ID [1-9]\d{7} · biel@exemplo.com$/);
  await page.getByRole('button', { name: 'SAIR DA CONTA' }).click();
  await expect(page.getByRole('tab', { name: 'Entrar' })).toHaveAttribute('aria-selected', 'true');

  const login = page.getByRole('form', { name: 'Entrar' });
  await login.getByLabel('E-mail ou apelido').fill('biel');
  await login.getByLabel('Senha', { exact: true }).fill('errada1');
  await login.getByRole('button', { name: 'ENTRAR' }).click();
  await expect(login.getByText('E-mail/apelido ou senha incorretos.')).toBeVisible();
  await login.getByLabel('Senha', { exact: true }).fill('segredo1');
  await login.getByLabel(/Lembrar login/).check();
  await login.getByRole('button', { name: 'ENTRAR' }).click();
  await expect(page.locator('.who b')).toHaveText('Biel');

  // lembrar login: outra aba/janela (sessionStorage novo) entra direto
  const other = await page.context().newPage();
  await other.goto('/lobby.html'); // janela nova: abertura de novo (some sozinha) e entra direto
  await expect(other.locator('.who b')).toHaveText('Biel', { timeout: 15_000 });
  await expect(other.getByRole('tab', { name: 'Entrar' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('conta: sem lembrar, nova janela pede login; jogo sem login volta para o lobby', async ({ page, context }) => {
  await context.addInitScript(() => sessionStorage.setItem('sfbr-abertura-v1', '1'));
  await page.goto('/lobby.html');
  const form = page.getByRole('form', { name: 'Criar conta' });
  await form.getByLabel('E-mail').fill('ana@exemplo.com');
  await form.getByLabel('Apelido (nick)').fill('Ana');
  await form.getByLabel(/^Senha/).fill('segredo2');
  await form.getByLabel('Confirmar senha').fill('segredo2');
  await form.getByRole('button', { name: 'CRIAR CONTA' }).click();
  await expect(page.locator('.who b')).toHaveText('Ana');

  const other = await page.context().newPage();
  await other.goto('/lobby.html');
  await expect(other.getByRole('tab', { name: 'Entrar' })).toHaveAttribute('aria-selected', 'true');
  await other.goto('/index.html?bots=0');
  await expect(other).toHaveURL(/lobby\.html/, { timeout: 30_000 });
});
