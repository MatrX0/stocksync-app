import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // @stocksync/shared ships TypeScript source, so it must be bundled into the output.
  noExternal: [/^@stocksync\//],
});
