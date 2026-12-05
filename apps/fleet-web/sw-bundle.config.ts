// The service worker's own build (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; the composite's
// V6): one classic script at `/sw.js`, bundled apart from the page, so it shares no chunk with it. vite.config.ts emits
// it; src/sw/sw-bundle.test.ts pins it. The build itself refuses a bundle that is not exactly the worker's own modules
// in one closed output: another module, a second chunk or asset, an import left to load at run time, or a way to load
// script at run time (`importScripts`, `import()`), any of which would let the worker run what the page's build did not
// make.
import { relative, resolve } from 'node:path';
import { build, type Rollup } from 'vite';

const APP = import.meta.dirname;

/** The worker's modules, relative to the app: its own files and the addresses, nothing of the page or a package. */
export const SW_MODULES = ['src/addresses.ts', 'src/sw/handlers.ts', 'src/sw/notice.ts', 'src/sw/service-worker.ts', 'src/sw/silence.ts'];

export type ServiceWorkerBundle = { code: string; modules: string[] };

/** What is wrong with a build's output, or null for a bundle that is exactly the worker's own. */
export function bundleProblems(output: ReadonlyArray<Rollup.OutputChunk | Rollup.OutputAsset>): string | null {
  if (output.length !== 1 || output[0].type !== 'chunk') return `the worker builds to ${output.length} outputs, not one chunk`;
  const [chunk] = output;
  if (chunk.imports.length > 0 || chunk.dynamicImports.length > 0) return `the worker's bundle loads ${[...chunk.imports, ...chunk.dynamicImports].join(', ')} at run time`;
  const modules = chunk.moduleIds.map((id) => relative(APP, id)).sort();
  if (modules.join() !== SW_MODULES.join()) return `the worker's bundle is ${modules.join(', ')}, not ${SW_MODULES.join(', ')}`;
  if (/\bimportScripts\b/.test(chunk.code)) return 'the worker loads script at run time (importScripts)';
  if (/\bimport\s*\(/.test(chunk.code)) return 'the worker loads a module at run time (import())';
  return null;
}

export async function buildServiceWorker(): Promise<ServiceWorkerBundle> {
  const output = (await build({
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      write: false,
      minify: true,
      lib: { entry: resolve(APP, 'src/sw/service-worker.ts'), formats: ['iife'], name: 'fleetServiceWorker', fileName: () => 'sw.js' },
    },
  })) as Rollup.RollupOutput[];
  const chunks = output.flatMap((o) => o.output);
  const problem = bundleProblems(chunks);
  if (problem !== null) throw new Error(problem);
  const [chunk] = chunks as [Rollup.OutputChunk];
  return { code: chunk.code, modules: chunk.moduleIds.map((id) => relative(APP, id)).sort() };
}
