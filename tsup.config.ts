import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    fixtures: 'src/fixtures.ts',
    reporter: 'src/reporter.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  splitting: false,
  // Inject __filename/__dirname shims in the ESM build so createRequire can
  // resolve native deps (better-sqlite3) relative to the installed package,
  // not the consumer's cwd (fatal under pnpm isolation).
  shims: true,
  external: ['better-sqlite3', '@playwright/test', 'node:sqlite'],
  outExtension({ format }) {
    return {
      js: format === 'cjs' ? '.js' : '.mjs',
    };
  },
});
