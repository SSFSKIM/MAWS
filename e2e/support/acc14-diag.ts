// acc14 (diagnostic, never committed to master): after daemon-idle's measured window, what the idle mawsd holds. vmmap's
// summary of the process; then mawsd (src/mawsd/acc14-diag.ts, on a request file and SIGUSR2) writes V8's heap, space and
// code statistics with its loaded modules, and a heap snapshot, which is reduced here to sizes and vetted labels only and
// deleted whatever happens. Every line is `[acc14] <kind> <json>` in the job log.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { declaredNames, heapOwners, typeTotals, vettedNames } from '../../scripts/acc14-heap-owners.mjs';

const ROOT = join(__dirname, '..', '..');
const jsUnder = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsUnder(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : [])) : []);
// zod's own names: what its files declare (its instances' constructor is a function `_`, their internals `Internals`)
// and the type names its `$constructor` calls give
function zodNames(): string[] {
  try {
    const dir = dirname(createRequire(join(ROOT, 'package.json')).resolve('zod/package.json'));
    const names = new Set<string>();
    for (const sub of ['v4/core', 'v4/classic']) {
      for (const f of readdirSync(join(dir, sub)).filter((n) => n.endsWith('.cjs')).map((n) => join(dir, sub, n))) {
        for (const m of readFileSync(f, 'latin1').matchAll(/\$constructor\("([A-Za-z$_][\w$]{0,60})"/g)) names.add(m[1]!);
        for (const name of declaredNames(f)) names.add(name);
      }
    }
    return [...names];
  } catch {
    return [];
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function acc14Diag(userData: string, pid: number): Promise<void> {
  const dir = join(userData, 'mawsd');
  const snapshot = join(dir, 'acc14.heapsnapshot');
  const statsFile = join(dir, 'acc14-stats.json');
  try {
    let vm: string;
    try {
      vm = execFileSync('vmmap', ['--summary', String(pid)], { encoding: 'utf8', maxBuffer: 32 << 20, timeout: 180_000 });
    } catch (error) {
      vm = `vmmap failed: ${String(error).slice(0, 300)}`;
    }
    const from = vm.indexOf('ReadOnly portion');
    console.log(`[acc14] vmmap ${JSON.stringify((from >= 0 ? vm.slice(from) : vm).split('\n').slice(0, 220))}`);
    try {
      const fp = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 120_000 });
      console.log(`[acc14] footprint ${JSON.stringify(fp.split('\n').slice(0, 80))}`);
    } catch (error) {
      console.log(`[acc14] footprint failed ${JSON.stringify(String(error).slice(0, 300))}`);
    }
    writeFileSync(join(dir, 'acc14-request'), '');
    process.kill(pid, 'SIGUSR2');
    const until = Date.now() + 180_000;
    while (!(existsSync(snapshot) && existsSync(statsFile))) {
      if (Date.now() > until) throw new Error('mawsd wrote no acc14 snapshot within 180 s');
      await sleep(500);
    }
    console.log(`[acc14] stats ${readFileSync(statsFile, 'utf8')}`);
    console.log(`[acc14] types ${JSON.stringify(await typeTotals(snapshot))}`);
    const bundles = jsUnder(join(ROOT, 'out', 'main'));
    const declared = bundles.flatMap((bundle) => [...declaredNames(bundle)]);
    console.log(`[acc14] owners ${JSON.stringify(await heapOwners(snapshot, { top: 80, names: vettedNames([...declared, ...zodNames()]) }))}`);
    const flushFile = join(dir, 'acc14-flush.json');
    const flushUntil = Date.now() + 60_000;
    while (!existsSync(flushFile) && Date.now() < flushUntil) await sleep(500);
    console.log(`[acc14] flush ${existsSync(flushFile) ? readFileSync(flushFile, 'utf8') : '"none within 60 s"'}`);
  } catch (error) {
    console.log(`[acc14] failed ${JSON.stringify(error instanceof Error ? error.message : String(error))}`);
  } finally {
    for (const file of [snapshot, `${snapshot}.partial`, statsFile, join(dir, 'acc14-request'), join(dir, 'acc14-flush.json')]) rmSync(file, { force: true });
  }
}
