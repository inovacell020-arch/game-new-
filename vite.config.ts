import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // duas páginas: o jogo (index.html) e o lobby (lobby.html)
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), lobby: resolve(import.meta.dirname, 'lobby.html') } },
  },
});
