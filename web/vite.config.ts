import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        // The pinned Transformers.js bundle references this same binary internally.
        assetFileNames: asset => asset.names.includes('ort-wasm-simd-threaded.jsep.wasm')
          ? 'ort/ort-wasm-simd-threaded.jsep.wasm'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
