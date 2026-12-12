import { rm } from 'node:fs/promises';
import { build } from 'esbuild';

await rm(new URL('../dist/chunks', import.meta.url), { recursive: true, force: true });
await build({
  entryPoints: ['src/index.ts', 'src/views.ts', 'src/detect/index.ts',
    'src/classify/index.ts', 'src/classify/embeddings.ts'],
  bundle: true,
  packages: 'external',
  splitting: true,
  format: 'esm',
  target: 'es2022',
  outdir: 'dist',
  chunkNames: 'chunks/[name]-[hash]',
});
