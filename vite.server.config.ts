import { defineConfig } from 'vite';
// Monta o servidor do modo online (server/main.ts) num arquivo só: dist-server/main.js.
// three e ws ficam de fora (vêm de node_modules).
export default defineConfig({
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-server',
    target: 'node20',
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'main.js' } },
  },
  ssr: { external: ['three', 'ws'] },
});
