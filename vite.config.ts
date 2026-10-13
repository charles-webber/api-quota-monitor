import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

export default defineConfig({
  plugins: [react(), tailwindcss(), { name: 'extension-assets', writeBundle() { execFileSync(process.execPath, ['scripts/finalize.mjs']); } }], base: './',
  build: { rollupOptions: {
    input: { popup: resolve('popup.html'), options: resolve('options.html'), statistics: resolve('statistics.html'), background: resolve('src/background/index.ts') },
    output: { entryFileNames: '[name].js', chunkFileNames: 'assets/[name]-[hash].js' },
  } },
});
