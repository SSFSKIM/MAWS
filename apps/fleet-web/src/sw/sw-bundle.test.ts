// The service worker's script graph, as its build makes it (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M5; V6): the built bundle's own module list is exactly the worker's files and the addresses, in one closed output that
// loads nothing at run time; and the build refuses every other shape, so the shipped `/sw.js` cannot be one.
import { describe, expect, it } from 'vitest';
import type { Rollup } from 'vite';
import { bundleProblems, buildServiceWorker, SW_MODULES } from '../../sw-bundle.config';

const APP = new URL('../../', import.meta.url).pathname;
const chunk = (more: Partial<Rollup.OutputChunk> = {}) =>
  ({ type: 'chunk', imports: [], dynamicImports: [], moduleIds: SW_MODULES.map((m) => `${APP}${m}`), code: '(function(){self.addEventListener("push",()=>{})})();', ...more }) as Rollup.OutputChunk;

describe('the service worker’s bundle', () => {
  it('is built from the worker’s own files and the addresses alone, in one output that loads nothing at run time', async () => {
    const bundle = await buildServiceWorker();
    expect(bundle.modules).toEqual(['src/addresses.ts', 'src/sw/handlers.ts', 'src/sw/notice.ts', 'src/sw/service-worker.ts', 'src/sw/silence.ts']);
    expect(bundle.code).not.toMatch(/\bimportScripts\b|\bimport\s*\(/);
    expect(bundle.code).toMatch(/^\(function\(\)\{/);
  });

  it('is refused for any other shape: another module, a second output, an import left to run time, a run-time load', () => {
    expect(bundleProblems([chunk()])).toBeNull();
    expect(bundleProblems([chunk({ moduleIds: [...chunk().moduleIds, `${APP}src/store/client.ts`] })])).toMatch(/src\/store\/client\.ts/);
    expect(bundleProblems([chunk({ moduleIds: [...chunk().moduleIds, `${APP}../../node_modules/zod/index.js`] })])).toMatch(/zod/);
    expect(bundleProblems([chunk(), { type: 'asset', fileName: 'x.js', source: '' } as Rollup.OutputAsset])).toMatch(/2 outputs/);
    expect(bundleProblems([chunk({ imports: ['other.js'] })])).toMatch(/other\.js/);
    expect(bundleProblems([chunk({ dynamicImports: ['late.js'] })])).toMatch(/late\.js/);
    expect(bundleProblems([chunk({ code: 'importScripts("/api/store/x.js")' })])).toMatch(/importScripts/);
    expect(bundleProblems([chunk({ code: 'import ("/api/store/x.js")' })])).toMatch(/import\(\)/);
  });
});
