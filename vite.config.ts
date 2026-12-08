import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // duas páginas: o jogo (index.html) e o lobby (lobby.html)
    rollupOptions: { input: { main: fileURLToPath(new URL('index.html', import.meta.url)), lobby: fileURLToPath(new URL('lobby.html', import.meta.url)) } },
  },
});
