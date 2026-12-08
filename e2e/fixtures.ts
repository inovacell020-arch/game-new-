import { test as base, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';

// Jogador já logado ("lembrar login"), para os testes que não são da tela de conta.
// Monta no navegador a mesma coisa que src/account guarda depois de um cadastro:
// a conta (com o SHA-256 do token) e o token no localStorage. A senha não importa aqui.
export function seedLogin(nick = 'Tester') {
  const id = randomBytes(16).toString('hex');
  const token = randomBytes(32).toString('hex');
  const accounts = JSON.stringify({ v: 1, accounts: [{
    id, email: 'tester@exemplo.com', nick, salt: '00'.repeat(16), hash: '00'.repeat(32), iter: 1, created: 0,
    sessions: [{ h: createHash('sha256').update(token).digest('hex'), exp: Date.now() + 24 * 3600_000 }],
  }] });
  return { id, accounts, session: JSON.stringify({ id, token }) };
}

export const test = base.extend({
  page: async ({ page }, use) => {
    const s = seedLogin();
    await page.addInitScript((s) => {
      sessionStorage.setItem('sfbr-abertura-v1', '1'); // pula a abertura com o nome do jogo
      if (localStorage.getItem('sfbr-contas-v1')) return; // só na primeira página: depois o teste manda
      localStorage.setItem('sfbr-contas-v1', s.accounts);
      localStorage.setItem('sfbr-sessao-v1', s.session);
      localStorage.setItem('sfbr-conta-ativa-v1', s.id);
      localStorage.setItem('sfbr-dados-adotados-v1', '1');
    }, s);
    await use(page);
  },
});
export { expect };
