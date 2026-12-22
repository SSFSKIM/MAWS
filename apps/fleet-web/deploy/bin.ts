// `pnpm --filter fleet-web deployment <staging|production>` (deploy/README.md). Node's own type stripping cannot load
// the protocol module (its imports name no extension), so, as desk-hub's deploy/bin.ts does, this launcher bundles the
// command with esbuild first and runs its `main`, with Fleet Web's and the hub's directories fixed in the bundle.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'fleet-deployment-'));
const outfile = join(dir, 'deploy.mjs');
await build({
  entryPoints: [resolve(import.meta.dirname, 'deploy.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  logLevel: 'error',
  // The bundle runs from a temporary directory; the deploy finds the apps' files from here.
  define: {
    'process.env.FLEET_WEB_APP': JSON.stringify(resolve(import.meta.dirname, '..')),
    'process.env.DESK_HUB_APP': JSON.stringify(resolve(import.meta.dirname, '..', '..', 'desk-hub')),
  },
});
const { main } = (await import(pathToFileURL(outfile).href)) as { main: (argv: string[]) => Promise<number> };
rmSync(dir, { recursive: true, force: true });
const status = await main(process.argv.slice(2));
process.stdout.write('', () => process.exit(status));
