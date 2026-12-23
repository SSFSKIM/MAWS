// The child-process helpers of the SSH connection (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): a channel's
// stdin fed through many drains without gathering listeners, and a stderr kept by its tail.
import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { feed, gather, STDERR_TAIL } from './process';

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
});
