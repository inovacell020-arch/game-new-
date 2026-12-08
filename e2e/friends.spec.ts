import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';

// Amigos com a versão local das contas: duas contas no mesmo navegador.
// Tester busca Parceiro pelo ID e manda pedido; Parceiro entra e aceita; os dois viram amigos.

function stored(nick: string, tag: string, token: string) {
  return {
    id: randomBytes(16).toString('hex'), tag, email: `${nick.toLowerCase()}@exemplo.com`, nick,
    salt: '00'.repeat(16), hash: '00'.repeat(32), iter: 1, created: 0,
    sessions: [{ h: createHash('sha256').update(token).digest('hex'), exp: Date.now() + 24 * 3600_000 }],
  };
}

test('amigos: buscar pelo ID, enviar pedido, outra conta aceita', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const tA = randomBytes(32).toString('hex'), tB = randomBytes(32).toString('hex');
  const a = stored('Tester', '11112222', tA), b = stored('Parceiro', '33334444', tB);
  await page.addInitScript((s) => {
    sessionStorage.setItem('sfbr-abertura-v1', '1');
    if (localStorage.getItem('sfbr-contas-v1')) return;
    localStorage.setItem('sfbr-contas-v1', s.accounts);
    localStorage.setItem('sfbr-sessao-v1', JSON.stringify({ id: s.id, token: s.token }));
    localStorage.setItem('sfbr-conta-ativa-v1', s.id);
    localStorage.setItem('sfbr-dados-adotados-v1', '1');
  }, { accounts: JSON.stringify({ v: 1, accounts: [a, b] }), id: a.id, token: tA });

  await page.goto('/lobby.html');
  await page.getByRole('button', { name: 'Amigos' }).click();
  await expect(page.locator('.my-id b')).toContainText('11112222');
  await page.getByRole('tab', { name: 'Buscar' }).click();
  await page.getByLabel('Buscar jogador por apelido ou ID').fill('#33334444');
  const row = page.locator('.friend-row', { hasText: 'Parceiro' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'ADICIONAR' }).click();
  await page.getByRole('tab', { name: /Pendentes/ }).click();
  await expect(page.locator('.friend-row', { hasText: 'Parceiro' })).toBeVisible();

  // troca para a conta do Parceiro (mesmo navegador)
  await page.evaluate((s) => {
    localStorage.setItem('sfbr-sessao-v1', JSON.stringify({ id: s.id, token: s.token }));
    localStorage.setItem('sfbr-conta-ativa-v1', s.id);
  }, { id: b.id, token: tB });
  await page.reload();
  await page.getByRole('button', { name: /Amigos/ }).first().click();
  await expect(page.getByRole('tab', { name: 'Pendentes (1)' })).toHaveAttribute('aria-selected', 'true');
  await page.locator('.friend-row', { hasText: 'Tester' }).getByRole('button', { name: 'ACEITAR' }).click();
  await page.getByRole('tab', { name: /Amigos \(1\)/ }).click();
  await expect(page.locator('.friend-row', { hasText: 'Tester' })).toBeVisible();
  expect(errors).toEqual([]);
});
