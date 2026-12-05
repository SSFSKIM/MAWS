import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build, defineConfig, type Plugin, type Rollup } from 'vite';

// Fleet Web's page (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md), built as apps/sheet-page is: the
// React plugin under the React Compiler, Tailwind's plugin, and the aliases MAWS's renderer modules need, so the page
// ships the same configuration of them. Built into dist/, the site Worker's assets (wrangler.site.jsonc). The site's
// policy runs scripts only from /assets/ and /sw.js (worker/policy.ts), so every script the build makes is a file there
// and the built index.html names its script and its stylesheet as files; no source maps.
/**
 * The service worker, built apart from the page as one classic script at `/sw.js` (M5), as desk-web builds its own: a
 * bundle of its own shares no chunk with the page, so it runs only its own files and src/addresses.ts
 * (src/sw/sw-imports.test.ts), and it needs no module-worker support. The site's policy lets a service worker run from
 * that one path.
 */
function serviceWorker(): Plugin {
  return {
    name: 'fleet-service-worker',
    apply: 'build',
    async generateBundle() {
      const output = (await build({
        configFile: false,
        publicDir: false,
        logLevel: 'warn',
        build: {
          write: false,
          minify: true,
          lib: { entry: resolve(import.meta.dirname, 'src/sw/service-worker.ts'), formats: ['iife'], name: 'fleetServiceWorker', fileName: () => 'sw.js' },
        },
      })) as Rollup.RollupOutput[];
      const [chunk] = output[0].output;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: chunk.code });
    },
  };
}

export default defineConfig({
  plugins: [react({ babel: { plugins: ['babel-plugin-react-compiler'] } }), tailwindcss(), serviceWorker()],
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, '../../src/shared'),
      '@artifacts': resolve(import.meta.dirname, '../../src/artifacts'),
      'shiki/wasm': resolve(import.meta.dirname, 'src/vendor/shiki-wasm-unused.ts'),
      lowlight: resolve(import.meta.dirname, '../../src/renderer/src/tools/code/review/lowlight-no-grammars.mjs'),
      'lowlight-engine': resolve(createRequire(resolve(import.meta.dirname, '../../package.json')).resolve('lowlight'), '../lib/index.js'),
    },
  },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    assetsDir: 'assets',
    rollupOptions: {
      // zod's own build carries `@__PURE__` comments where Rollup cannot read them, and says so for each; nothing of ours.
      onwarn: (warning, warn) => (warning.code === 'INVALID_ANNOTATION' && warning.id?.includes('/node_modules/zod/') ? undefined : warn(warning)),
    },
  },
});
