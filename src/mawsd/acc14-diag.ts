// acc14 (diagnostic, never committed to master): on a request file and SIGUSR2 under MAWS_E2E=1 (./index.ts), V8's heap,
// space and code statistics, process.memoryUsage() and the loaded modules (paths under out/main/ and node_modules/ only,
// with their sizes) to <dir>/acc14-stats.json, then a heap snapshot to <dir>/acc14.heapsnapshot, each published whole.
import { renameSync, statSync, writeFileSync } from 'node:fs';
import { Module } from 'node:module';
import { join } from 'node:path';
import { getHeapCodeStatistics, getHeapSpaceStatistics, getHeapStatistics, setFlagsFromString, writeHeapSnapshot } from 'node:v8';
import { runInNewContext } from 'node:vm';

export function writeAcc14(dir: string): void {
  const cache = (Module as unknown as { _cache?: Record<string, unknown> })._cache ?? {};
  const modules = Object.keys(cache).map((path) => {
    const main = path.lastIndexOf('/out/main/');
    const nm = path.lastIndexOf('/node_modules/');
    const rel = nm >= 0 ? `nm:${path.slice(nm + 14)}` : main >= 0 ? path.slice(main + 1) : '(elsewhere)';
    let bytes = -1;
    try {
      bytes = statSync(path).size;
    } catch {
      // gone
    }
    return { rel, bytes };
  });
  const stats = { heap: getHeapStatistics(), spaces: getHeapSpaceStatistics(), code: getHeapCodeStatistics(), memory: process.memoryUsage(), modules };
  writeFileSync(join(dir, 'acc14-stats.json.partial'), JSON.stringify(stats));
  renameSync(join(dir, 'acc14-stats.json.partial'), join(dir, 'acc14-stats.json'));
  const snapshot = join(dir, 'acc14.heapsnapshot');
  writeHeapSnapshot(`${snapshot}.partial`);
  renameSync(`${snapshot}.partial`, snapshot);
  // Then what flushing the idle bytecode would give back: the heap after two full collections, then after two more with
  // --stress-flush-code on (switched off again after; the age-based flags do not take once V8 runs), to
  // <dir>/acc14-flush.json
  const read = () => ({ heap: getHeapStatistics(), code: getHeapCodeStatistics(), spaces: getHeapSpaceStatistics() });
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  setFlagsFromString('--no-expose-gc');
  gc();
  gc();
  const settled = read();
  setFlagsFromString('--stress-flush-code');
  gc();
  gc();
  setFlagsFromString('--no-stress-flush-code');
  const flushed = read();
  writeFileSync(join(dir, 'acc14-flush.json.partial'), JSON.stringify({ settled, flushed }));
  renameSync(join(dir, 'acc14-flush.json.partial'), join(dir, 'acc14-flush.json'));
}
