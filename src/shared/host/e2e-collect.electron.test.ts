// The load scene's collection trigger on the runtime the hosts run (perf-under-load DL-67; e2e-collect.ts): the pinned
// Electron as Node with DL-63's --no-memory-pool, as every host launches, running e2e-collect.ts bundled with esbuild
// (a spawned runtime cannot load the TypeScript source). A process armed under MAWS_E2E=1 with its directory builds up
// garbage in V8's old generation and lets it go; once signalled, it answers and its footprint drops, which is what P-mem's
// `.collected` rows stand on. Unarmed, the signal reaches nothing and the process lives on. A Mac only: the footprint is
// macOS's phys_footprint, read as the load scene reads it (test/support/daemon-idle.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { readFootprints } from '../../../test/support/daemon-idle';
import { collectAnswerFile, collectArmedFile, E2E_COLLECT_DIR_ENV, E2E_COLLECT_SIGNAL, type CollectAnswer } from './e2e-collect';
import { NO_MEMORY_POOL } from './launch-flags';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const WAIT_MS = 30_000;
const MIB = 1_048_576;
// About 150 MiB of small objects kept across scavenges, so they are promoted, then let go: garbage in old-space pages
// that an idle process never collects by itself
const ITEMS = 2_500_000;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let dir = '';
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

async function until<T>(read: () => T | null, what: string): Promise<T> {
  const by = Date.now() + WAIT_MS;
  for (;;) {
    const value = read();
    if (value !== null) return value;
    if (Date.now() > by) throw new Error(`no ${what} in ${WAIT_MS} ms`);
    await sleep(100);
  }
}

describe.skipIf(process.platform !== 'darwin')('the collection trigger on the pinned Electron as Node', () => {
  it('armed, a signal collects the garbage a process holds: it answers, and its footprint drops; unarmed, the signal reaches nothing', async () => {
    dir = mkdtempSync(join(tmpdir(), 'maws-e2e-collect-'));
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
        `import { armE2eCollect } from ${JSON.stringify(join(__dirname, 'e2e-collect.ts'))};`,
        "const armed = armE2eCollect('mawsd');",
        'let keep: { i: number; s: string }[] | null = [];',
        `for (let i = 0; i < ${ITEMS}; i += 1) keep.push({ i, s: 'garbage ' + i });`,
        'keep = null;',
        "process.stdout.write(JSON.stringify({ armed }) + '\\n');",
        'setInterval(() => {}, 1 << 30);',
      ].join('\n'),
    );
    const bundle = join(dir, 'entry.cjs');
    buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
    const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
    const collect = join(dir, 'collect'); // the scene makes it, as here (e2e/support/load-scene.ts)
    mkdirSync(collect);
    const start = (env: Record<string, string>) => {
      const child = spawn(electron, ['--disable-sigusr1', NO_MEMORY_POOL, bundle], { env: { ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      const out = { stdout: '', stderr: '' };
      child.stdout!.on('data', (chunk) => (out.stdout += String(chunk)));
      child.stderr!.on('data', (chunk) => (out.stderr += String(chunk)));
      const ready = until(() => (out.stdout.includes('\n') ? (JSON.parse(out.stdout.split('\n')[0]!) as { armed: boolean }) : child.exitCode !== null ? { armed: false, exited: child.exitCode } : null), 'line from the child');
      return { child, out, ready };
    };
    const footprintMiB = (pid: number) => {
      const read = readFootprints([pid]).processes.get(pid);
      if (!read || 'errno' in read) throw new Error(`no footprint for ${pid}`);
      return read.footprintKiB / 1_024;
    };

    const armed = start({ MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: collect });
    expect(await armed.ready, armed.out.stderr).toEqual({ armed: true });
    const pid = armed.child.pid!;
    expect(JSON.parse(readFileSync(collectArmedFile(collect, 'mawsd', pid), 'utf8'))).toEqual({ role: 'mawsd', pid, signal: E2E_COLLECT_SIGNAL });
    const before = footprintMiB(pid);
    process.kill(pid, E2E_COLLECT_SIGNAL);
    const answer = await until(() => (existsSync(collectAnswerFile(collect, 'mawsd', pid, 1)) ? (JSON.parse(readFileSync(collectAnswerFile(collect, 'mawsd', pid, 1), 'utf8')) as CollectAnswer) : null), 'answer');
    await sleep(1_000); // what V8 releases on a background task after the collection
    const after = footprintMiB(pid);
    if ('failed' in answer) throw new Error(`the collection failed: ${answer.failed}`);
    expect(answer).toMatchObject({ role: 'mawsd', pid, n: 1 });
    expect(answer.heap.before.used / MIB, 'the garbage was in the heap until the signal').toBeGreaterThan(60);
    expect(answer.heap.after.used / MIB, 'and the collection let it go').toBeLessThan(answer.heap.before.used / MIB / 4);
    expect(before - after, `footprint ${before.toFixed(1)} MiB before the signal, ${after.toFixed(1)} after`).toBeGreaterThan(40);
    expect(armed.child.exitCode).toBeNull();

    const unarmed = start({});
    expect(await unarmed.ready, unarmed.out.stderr).toEqual({ armed: false });
    process.kill(unarmed.child.pid!, E2E_COLLECT_SIGNAL);
    await sleep(1_000);
    expect([unarmed.child.exitCode, unarmed.child.signalCode], 'SIGWINCH is ignored by default').toEqual([null, null]);
    expect(existsSync(collectAnswerFile(collect, 'mawsd', unarmed.child.pid!, 1))).toBe(false);
  }, 90_000);
});
