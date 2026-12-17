// `cool`'s collection pass (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-67). After the window's last
// regular sample, every process of the scene that runs V8 does one full, memory-reducing collection: main through
// Playwright's handle (V8's last-resort collection, its gc made as src/shared/host/idle-collect.ts makes it), every web
// contents' renderer through CDP (HeapProfiler.collectGarbage), and each detached Node host on its own e2e trigger
// (src/shared/host/e2e-collect.ts). Once they have settled, one more footprint sample gives the `.collected` rows P-mem
// and P-heap compare (collectedMetrics). It runs after the window's clock, so the window's CPU and wakeup rows, read up
// to its last regular sample, carry none of its cost.
//
// Main and the renderers need nothing of the product, so a base build without DL-67 is collected there too. A host is
// signalled only once it has stated its trigger (its armed file, written after its listener is installed): no build
// without the listener is ever sent the signal. A process that runs V8 and was not collected, for whatever reason, reads
// null, and the pass says why in words of its own (no error text: it can carry a path, DL-12).
import { existsSync, readFileSync } from 'node:fs';
import { collectAnswerFile, collectArmedFile, E2E_COLLECT_SIGNAL, type CollectAnswer, type CollectArmed } from '@shared/host/e2e-collect';
import { COLLECTED, collectedMetrics, NO_V8_ROLES, type CollectionPass, type Metric } from '../../test/support/load';
import type { Scene } from './load-scene';

// The detached Node hosts the sampler labels (load-sampler.ts), each collected by the trigger its own build arms
const HOSTS = new Set(['mawsd', 'engine-host', 'pty-host']);
// A host's answer to its signal: its collection is synchronous, tens to a few hundred ms, run at its next turn
const ANSWER_MS = 15_000;
// After the last collection, before the sample: what V8 releases on a background task once a collection is done (the
// probe's memory reading waits as long for its last reading, src/shared/perf/load-probe.ts MEMORY_LATE_MS)
export const COLLECT_SETTLE_MS = 10_000;
// The sample's label in samples.jsonl
export const COLLECTED_SAMPLE = `cool${COLLECTED}`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

const readJson = <T>(path: string): T | null => {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null; // a file is renamed into place whole, so this is one not there yet
  }
};

export interface Collected {
  metrics: Record<string, Metric>; // the `.collected` rows of `cool`
  pass: CollectionPass;
}

/** The pass (see the header), on a measured scene right after `cool`'s end edge; null where the scene has no sampler. */
export async function collectionPass(scene: Scene): Promise<Collected | null> {
  const sampler = scene.sampler;
  const dir = scene.collectDir;
  if (sampler === null || dir === null) return null;
  const listed = await sampler.processes();
  const roleOf = new Map(listed.map((p) => [p.pid, p.role]));
  const collected = new Set<number>();
  const missed: CollectionPass['missed'] = [];
  const miss = (pid: number, why: string, role = roleOf.get(pid) ?? 'unknown') => {
    if (!missed.some((m) => m.pid === pid)) missed.push({ role, pid, why });
  };

  // every web contents' renderer, on the debugger main holds for it: one the product attached (a browser tab's, for cua
  // or focus) is used as it stands, sent the collection alone and never detached; one attached here is detached at once.
  // A renderer is collected when a collection of any page it hosts succeeded, since its pages share one heap.
  try {
    const renderers = await scene.app.evaluate(async ({ webContents }) => {
      const ok = new Set<number>();
      const refused = new Set<number>();
      for (const contents of webContents.getAllWebContents()) {
        if (contents.isDestroyed() || contents.isCrashed()) continue;
        const pid = contents.getOSProcessId();
        if (pid <= 0) continue;
        const dbg = contents.debugger;
        const ours = !dbg.isAttached();
        try {
          if (ours) {
            dbg.attach('1.3');
            await dbg.sendCommand('HeapProfiler.enable');
          }
          await dbg.sendCommand('HeapProfiler.collectGarbage');
          ok.add(pid);
        } catch {
          refused.add(pid);
        } finally {
          if (ours && dbg.isAttached()) dbg.detach();
        }
      }
      return { ok: [...ok], refused: [...refused].filter((pid) => !ok.has(pid)) };
    });
    for (const pid of renderers.ok) collected.add(pid);
    for (const pid of renderers.refused) miss(pid, 'CDP refused its collection');
  } catch {
    // nothing collected: every renderer reads null below
  }

  // main: V8's last-resort collection, its gc extension made in a fresh context while --expose-gc is on, then off again
  try {
    collected.add(
      await scene.app.evaluate(() => {
        type Gc = (options: { type: 'major'; execution: 'sync'; flavor: 'last-resort' }) => void;
        let gc = (globalThis as { gc?: Gc }).gc;
        if (typeof gc !== 'function') {
          const v8 = process.getBuiltinModule('node:v8') as typeof import('node:v8');
          v8.setFlagsFromString('--expose-gc');
          try {
            gc = (process.getBuiltinModule('node:vm') as typeof import('node:vm')).runInNewContext('gc') as Gc;
          } finally {
            v8.setFlagsFromString('--no-expose-gc');
          }
        }
        gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
        return process.pid;
      }),
    );
  } catch {
    // main reads null below
  }

  // the hosts: each signalled only once it has stated its trigger, and collected once it answers
  const asked: { role: string; pid: number; file: string }[] = [];
  for (const { pid, role } of listed.filter((p) => HOSTS.has(p.role))) {
    const armed = readJson<CollectArmed>(collectArmedFile(dir, role, pid));
    if (armed === null || armed.pid !== pid || armed.role !== role) {
      miss(pid, 'its build states no collection trigger');
      continue;
    }
    if (armed.signal !== E2E_COLLECT_SIGNAL) {
      miss(pid, 'its build states another trigger than this driver sends');
      continue;
    }
    let n = 1;
    while (existsSync(collectAnswerFile(dir, role, pid, n))) n += 1;
    try {
      process.kill(pid, E2E_COLLECT_SIGNAL);
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
      miss(pid, `the signal was refused${/^E[A-Z]{2,15}$/.test(code) ? ` (${code})` : ''}`);
      continue;
    }
    asked.push({ role, pid, file: collectAnswerFile(dir, role, pid, n) });
  }
  const answerBy = Date.now() + ANSWER_MS;
  for (const { role, pid, file } of asked) {
    let answer = readJson<CollectAnswer>(file);
    while (answer === null && Date.now() < answerBy) {
      await sleep(100);
      answer = readJson<CollectAnswer>(file);
    }
    if (answer === null) miss(pid, `no answer in ${ANSWER_MS / 1_000} s`, role);
    else if ('failed' in answer) miss(pid, 'its collection failed', role);
    else collected.add(pid);
  }

  await sleep(COLLECT_SETTLE_MS);
  // a reader that fails, as a period's sample can, leaves this arm no `.collected` rows: load-compare reads them unavailable
  const sample = await sampler.take(COLLECTED_SAMPLE).catch(() => null);
  if (sample === null) return null;
  // what runs V8 and was not collected: a renderer with no web contents, a process that started after the listing
  for (const p of sample.procs) if (p.role !== 'stub' && !NO_V8_ROLES.has(p.role) && !collected.has(p.pid)) miss(p.pid, 'not collected', p.role);
  const metrics = collectedMetrics(sample, collected);
  let heap: number | null = null;
  try {
    heap = Math.round((await scene.reader.heapAfterGc()) * 100) / 100;
  } catch {
    // unavailable, never zero
  }
  metrics[`heap.renderer${COLLECTED}`] = { value: heap, unit: 'MiB' };
  // the processes the sample read: one gone since the listing has no row to explain
  return { metrics, pass: { at: sample.at, settleMs: COLLECT_SETTLE_MS, missed: missed.filter((m) => sample.procs.some((p) => p.pid === m.pid)) } };
}
