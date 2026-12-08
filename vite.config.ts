import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // páginas: o jogo (index.html) e o lobby (lobby.html).
    // patentes.html (tabela + botões de teste de XP) e armas.html (todas as armas lado a lado) só entram com SFBR_DEMO=1, nunca no jogo publicado.
    rollupOptions: { input: { main: fileURLToPath(new URL('index.html', import.meta.url)), lobby: fileURLToPath(new URL('lobby.html', import.meta.url)),
      ...(process.env.SFBR_DEMO === '1' ? { patentes: fileURLToPath(new URL('patentes.html', import.meta.url)), armas: fileURLToPath(new URL('armas.html', import.meta.url)) } : {}) } },
  },
});
