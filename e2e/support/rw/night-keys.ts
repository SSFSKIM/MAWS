// RW10 G6, measured as in rw.results.ts: from the page's write to its hearing B's echo, not a paint.
import { createHash } from 'node:crypto';
import { keyFixture } from '../../../test/support/rw/night-keys-host';
import { routeFailure } from '../../../test/support/rw/paired';
import { B_NAME } from '../remote-scene';
import type { Native } from './native';
import { link } from './route';

type Condition = 'idle' | 'save' | 'read' | 'diff';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const boundMs = 100;

export async function keys(n: Native, rehearsal: boolean) {
  const { route, app, cwd } = n;
  const path = n.cell.path;
  if (!route || route.path !== path || !/^macos\/(direct|relay)\/quick$/.test(path) || !n.scene)
    throw new Error('keys: expected the quick Mac route');
  const carrier = route.direct ? 'direct' : 'relay';
  const machine = n.scene.b.ref;
  const peer = { ref: machine, name: B_NAME };
  const meter = () => ({ ...route.traffic, revision: route.revision });
  let stage = 'preparing the checkout';
  try {
    // B's producer lives outside B's synthetic home. A trust record alone does not register a folder.
    await n.host.request('session.projects.add', { directory: cwd });
    if (await n.host.request('night.keys.prepare') !== true) throw new Error();
    const { initial, bytes } = keyFixture;
    const hashes = [digest(initial), digest('a'.repeat(bytes)), digest('b'.repeat(bytes))];
    stage = 'starting the echo terminal';
    // Keep one terminal and its listeners on the page. Only timings and counts come back from the page.
    const terminal = await app.page.evaluateHandle(async ({ machine, cwd, fixture, hashes, rehearsal }) => {
      const { file, changes, bytes } = fixture;
      const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
      async function ask<T>(command: string, input: unknown): Promise<T> {
        const result = await window.maws.invoke(command as never, input as never, machine);
        if (!result.ok) throw new Error('command refused: ' + command);
        return result.value as T;
      }
      const { binding } = await ask<{binding: string}>('folder.open', { path: cwd });
      if (!binding) throw new Error('checkout not open');
      const { ptyId } = await ask<{ptyId: string}>('pty.spawnIn', { binding, chat: 'test-chat', label: 'typing', cols: 80, rows: 24 });
      if (!ptyId) throw new Error('terminal not started');
      await ask('pty.attach', { ptyId });
      let received = 0;
      let echo: ((data: Uint8Array) => void) | undefined;
      const off = window.maws.on('pty.data', (event, from) => {
        if (from === machine && event.ptyId === ptyId) {
          received += event.data.length;
          echo?.(event.data);
        }
      });
      type Transfer = { ms: number; keys: number; echoes: number };
      async function write(data: string, byte: number, row?: Transfer) {
        let timer: number | undefined;
        const back = new Promise<number>((resolve, reject) => {
          timer = window.setTimeout(() => reject(new Error(received ? 'missing echo' : 'no terminal data')), 15_000);
          echo = chunk => {
            if (!chunk.includes(byte)) return;
            resolve(performance.now());
            if (row && !row.ms) row.echoes++;
            echo = undefined;
          };
        });
        try {
          const start = performance.now();
          const [heard] = await Promise.all([back, ask('pty.write', { ptyId, data })]);
          return heard - start;
        } finally {
          clearTimeout(timer);
          echo = undefined;
        }
      }
      // Drain input before the Mac's canonical line buffer fills. Only the running command produces
      // the ready byte; the shell's echo of the command contains its printable octal spelling.
      await wait(3000);
      await write("stty echo -icanon min 1 time 0 && printf '\\176' && exec cat >/dev/null\n", 126);
      const target = { binding, path: cwd + '/' + file };
      const texts = ['', 'a'.repeat(bytes), 'b'.repeat(bytes)];
      const patches = changes.map(({ path, line }) => ({
        path, suffix: '\n' + ('+' + line).repeat(bytes / changes.length / line.length),
      }));
      let saved = 0;
      async function transfer(kind: Condition) {
        if (kind === 'save') {
          const next = saved === 1 ? 2 : 1;
          const answer = await ask<{status: string; hash: string}>('folder.write', {
            ...target, expectedHash: hashes[saved], content: texts[next],
          });
          if (answer.status !== 'ok' || answer.hash !== hashes[next]) throw new Error('save mismatch');
          saved = next;
        } else if (kind === 'read') {
          const answer = await ask<{status: string; content: string; hash: string}>('folder.read', { ...target, hash: true, length: bytes });
          if (answer.status !== 'read' || answer.content !== texts[saved] || answer.hash !== hashes[saved]) throw new Error('read mismatch');
        } else {
          for (const { path, suffix } of patches) {
            const answer = await ask<{status: string; value: {patch: string}}>('folder.git.diff', { binding, scope: 'untracked', path });
            if (answer.status !== 'read' || !answer.value.patch.endsWith(suffix)) throw new Error('diff mismatch');
          }
        }
      }
      return {
        async run(kind: Condition) {
          const ms: number[] = [];
          const transfers: Transfer[] = [];
          let stop = false, failed = false;
          let covered = 0;
          // Each key names the outstanding transfer when pressed. Count echoes heard before that same
          // transfer ended too, but retain every sample, including the slow ones spanning a boundary.
          const bulk = (async () => {
            while (kind !== 'idle' && !stop) {
              const row = { ms: 0, keys: 0, echoes: 0 };
              transfers.push(row);
              const start = performance.now();
              await transfer(kind);
              row.ms = performance.now() - start;
            }
          })().catch(() => { failed = true; });
          try {
            while (!failed && (ms.length < (rehearsal ? 10 : 240) || (!rehearsal && kind !== 'idle' && covered < 8))) {
              const row = transfers.at(-1);
              if (row && row.keys++ === 0) covered++;
              const key = ms.length % 2 ? 'x' : 'y';
              ms.push(await write(key, key.charCodeAt(0), row));
              await wait(20);
            }
          } finally {
            stop = true;
            await bulk;
          }
          if (failed) throw new Error('bulk failed');
          return { ms, transfers, covered };
        },
        async close() {
          off();
          await ask('pty.kill', { ptyId });
        },
      };
    }, { machine, cwd, fixture: keyFixture, hashes, rehearsal });

    try {
      stage = 'confirming the starting carrier';
      if ((await link(app, peer, true))?.carrier !== carrier) throw new Error();
      const measure = async (kind: Condition) => {
        stage = 'measuring ' + kind;
        const before = meter();
        const sample = await terminal.evaluate((t, k) => t.run(k), kind);
        const after = meter();
        stage = 'verifying the ' + kind + ' carrier';
        const traffic = { up: after.up - before.up, down: after.down - before.down };
        if (routeFailure(path, { before, after, link: await link(app, peer) }) ||
            (kind === 'save' ? traffic.up : traffic.down) < bytes * sample.transfers.length) throw new Error();
        const sorted = [...sample.ms].sort((a, b) => a - b);
        const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
        return { ...sample, traffic, median: rank(.5), p95: rank(.95) };
      };
      const idle = await measure('idle');
      const beside = async (kind: Exclude<Condition, 'idle'>) => {
        const row = await measure(kind);
        const extra = row.p95 - idle.p95;
        return { ...row, extra };
      };
      const save = await beside('save');
      stage = 'checking the saved file on B';
      if (await n.host.request('night.keys.verify') !== true) throw new Error();
      const read = await beside('read');
      const diff = await beside('diff');
      stage = 'closing the terminal';
      return { carrier, rehearsal, bytes, boundMs, idle, save, read, diff };
    } finally {
      try { await terminal.evaluate(t => t.close()); } finally { await terminal.dispose(); }
    }
  } catch (error) {
    const reason = error instanceof Error && error.message.match(/checkout not open|terminal not started|command refused: [a-z.]+|missing echo|no terminal data|bulk failed|save mismatch|read mismatch|diff mismatch/i)?.[0];
    throw new Error('keys: failed while ' + stage + (reason ? ' (' + reason + ')' : ''), { cause: error });
  }
}

export function keysReport(data: Awaited<ReturnType<typeof keys>>, valid: boolean): string {
  const { carrier, rehearsal, boundMs, idle } = data;
  const verdict = (extra: number) => rehearsal ? 'rehearsal' : !valid ? 'unverified' : extra <= boundMs ? 'pass' : 'miss';
  return [
    `**${carrier}: ${verdict(Math.max(data.save.extra, data.read.extra, data.diff.extra))}.** Write to PTY echo, ms. At most ${boundMs} ms extra at p95. Each transfer is 5 MiB (diff: two 2.5 MiB files).`,
    '',
    '| Beside | Keys | Transfers with keys / total | Echoes before transfer ended | Median | p95 | Extra p95 | Verdict |',
    '|---|---:|---:|---:|---:|---:|---:|---|',
    `| Idle | ${idle.ms.length} | — | — | ${idle.median.toFixed(1)} | ${idle.p95.toFixed(1)} | — | — |`,
    ...(['save', 'read', 'diff'] as const).map(kind => {
      const row = data[kind];
      const heard = row.transfers.reduce((count, t) => count + t.echoes, 0);
      return `| ${kind} | ${row.ms.length} | ${row.covered} / ${row.transfers.length} | ${heard} | ${row.median.toFixed(1)} | ${row.p95.toFixed(1)} | ${row.extra.toFixed(1)} | ${verdict(row.extra)} |`;
    }),
  ].join('\n');
}
