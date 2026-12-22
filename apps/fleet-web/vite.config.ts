import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { buildServiceWorker } from './sw-bundle.config';

// Fleet Web's page (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md), built as apps/sheet-page is: the
// React plugin under the React Compiler, Tailwind's plugin, and the aliases MAWS's renderer modules need, so the page
// ships the same configuration of them. Built into dist/, the site Worker's assets (wrangler.site.jsonc). The site's
// policy runs scripts only from /assets/ and /sw.js (worker/policy.ts), so every script the build makes is a file there
// and the built index.html names its script and its stylesheet as files; no source maps.
/** The service worker, built apart from the page as one classic script at `/sw.js` (sw-bundle.config.ts), whose build
 * refuses anything but the worker's own modules in one closed output. */
function serviceWorker(): Plugin {
  return {
    name: 'fleet-service-worker',
    apply: 'build',
    async generateBundle() {
      const { code } = await buildServiceWorker();
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: code });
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
