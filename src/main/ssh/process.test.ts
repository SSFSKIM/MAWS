// The child-process helpers of the SSH connection (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): a channel's
// stdin fed through many drains without gathering listeners, and a stderr kept by its tail.
import { spawn } from 'node:child_process';
import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { endProcess, feed, gather, holdGroup, OUTPUT_LIMIT, STDERR_TAIL } from './process';

function slowSink(): Writable & { received: number } {
  const sink = Object.assign(
    new Writable({
      highWaterMark: 4,
      write(chunk: Buffer, _encoding, callback) {
        sink.received += chunk.length;
        setTimeout(callback, 1);
      },
    }),
    { received: 0 },
  );
  return sink;
}

describe('feed', () => {
  it('writes through many drain cycles and leaves no drain or close listener behind', async () => {
    const sink = slowSink();
    const closeListeners = sink.listenerCount('close');
    const sizes: number[] = [];
    const chunks = Array.from({ length: 25 }, () => new Uint8Array(16));
    await feed(sink, (async function* () { yield* chunks; })(), (bytes) => sizes.push(bytes));
    expect(sink.received).toBe(25 * 16);
    expect(sizes.at(-1)).toBe(25 * 16);
    expect(sink.listenerCount('drain')).toBe(0);
    expect(sink.listenerCount('close')).toBe(closeListeners);
  });

  it('stops when the stream closes while it waits for a drain, and takes its listeners off', async () => {
    const stuck = new Writable({ highWaterMark: 4, write: () => undefined }); // never calls back: never drains
    const fed = feed(stuck, (async function* () { yield new Uint8Array(16); yield new Uint8Array(16); })());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stuck.listenerCount('drain')).toBe(1);
    stuck.destroy();
    await fed;
    expect(stuck.listenerCount('drain')).toBe(0);
  });
});

describe('gather', () => {
  it('keeps a stderr’s last bytes, where ssh says why it stopped', async () => {
    const stream = new PassThrough();
    const kept = gather(stream, 'tail');
    stream.write('first line\n');
    stream.write(`${'x'.repeat(STDERR_TAIL)}\n`);
    stream.end('last line\n');
    await new Promise((resolve) => stream.on('end', resolve).resume());
    expect(kept.text().endsWith('last line\n')).toBe(true);
    expect(kept.text()).not.toContain('first line');
    expect(kept.text().length).toBeLessThanOrEqual(STDERR_TAIL);
  });

  it('drops the line the cut fell in, so no fragment of it (an answer echoed back, say) is kept', async () => {
    const stream = new PassThrough();
    const kept = gather(stream, 'tail');
    const rest = `${'a'.repeat(STDERR_TAIL - 11)}\n`; // the cut falls 10 bytes before the end of the line before it
    stream.write('first line\n');
    stream.write('echoed correct-horse-staple-77\n');
    stream.end(rest);
    await new Promise((resolve) => stream.on('end', resolve).resume());
    expect(kept.text()).toBe(rest);
    const long = new PassThrough();
    const none = gather(long, 'tail');
    long.end(`echoed correct-horse-staple-77 ${'b'.repeat(STDERR_TAIL)}`); // one line longer than the tail: nothing of it
    await new Promise((resolve) => long.on('end', resolve).resume());
    expect(none.text()).toBe('');
  });

  it('says when a stdout passed its limit', async () => {
    const stream = new PassThrough();
    const kept = gather(stream, 'head');
    stream.end(Buffer.alloc(OUTPUT_LIMIT + 1, 'y'));
    await new Promise((resolve) => stream.on('end', resolve).resume());
    expect(kept.clipped()).toBe(true);
    expect(kept.text().length).toBe(OUTPUT_LIMIT);
  });
});

// A group leader whose helper ignores SIGTERM, as a ProxyCommand may: the helper's pid on stdout, then the leader waits
// for `leaderExits` (a SIGTERM, or its own end).
function leaderWithStubbornHelper(leaderExits: 'on-term' | 'by-itself') {
  const script = `(trap '' TERM; exec sleep 30) & echo $!; ${leaderExits === 'by-itself' ? 'sleep 0.3; exit 0' : 'sleep 30'}`;
  const child = spawn('/bin/sh', ['-c', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const helper = new Promise<number>((resolve) => child.stdout!.once('data', (data) => resolve(Number(String(data).trim()))));
  return { child, helper };
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function goneWithin(pid: number, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (!alive(pid)) return true;
  return !alive(pid);
}

describe('holdGroup', () => {
  it('kills what is left of the group once its leader exits by itself: a helper that ignores SIGTERM does not survive', async () => {
    const { child, helper } = leaderWithStubbornHelper('by-itself');
    holdGroup(child);
    const pid = await helper;
    await new Promise((resolve) => child.once('exit', resolve));
    expect(await goneWithin(pid, 2_000)).toBe(true);
  });

  it('kills it when the leader is ended: SIGTERM ends the leader, and its helper goes with the group', async () => {
    const { child, helper } = leaderWithStubbornHelper('on-term');
    holdGroup(child);
    const pid = await helper;
    await endProcess(child, true);
    expect(await goneWithin(pid, 2_000)).toBe(true);
  });
});
