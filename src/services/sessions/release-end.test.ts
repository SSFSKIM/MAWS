// MAWS #974: `sminos release <id> --end` when the person archives or deletes a session, once at a time, and again on a
// ladder while sminos answers 1 (its delivery lock busy) or not at all; what is still to be ended is kept on disk, so a
// spine that unloads meanwhile leaves it to the next load.
import { describe, expect, it } from 'vitest';
import type { ReleaseAnswer } from '../sheet/release';
import { RELEASE_END_RETRY_MS, startReleaseEnder, type KeptEnd } from './release-end';

const at = (session: string) => ({ session, cwd: '/work/checkout' });

function world(answers: ReleaseAnswer[], disk: { kept: KeptEnd[] } = { kept: [] }) {
  const calls: string[] = [];
  const timers: { ms: number; run: () => void }[] = [];
  const ender = startReleaseEnder({
    locate: async () => ({ path: '/bin/sminos', env: {} }),
    kept: { read: async () => disk.kept, write: async (ends) => void (disk.kept = ends) },
    call: async (_cli, session, end) => {
      calls.push(`${session}${end ? ' --end' : ''}`);
      return answers.shift() ?? 'done';
    },
    after: (ms, run) => {
      timers.push({ ms, run });
      return () => {};
    },
    log: () => {},
  });
  return { ender, calls, timers, disk };
}

describe('the release’s end on archive and delete', () => {
  it('calls it again on the ladder while sminos answers 1, and stops once it is done', async () => {
    const w = world(['refused', 'refused', 'done']);
    w.ender.end(at('s-1'));
    await w.ender.idle();
    expect(w.timers.map((t) => t.ms)).toEqual([RELEASE_END_RETRY_MS[0]]);
    w.timers[0]!.run();
    await w.ender.idle();
    expect(w.timers.map((t) => t.ms)).toEqual(RELEASE_END_RETRY_MS.slice(0, 2));
    w.timers[1]!.run();
    await w.ender.idle();
    expect(w.calls).toEqual(['s-1 --end', 's-1 --end', 's-1 --end']);
    expect(w.timers).toHaveLength(2);
  });

  it('keeps what is still to be ended across an unload, its ladder where it was, and forgets what is done or given up', async () => {
    const w = world(['refused']);
    w.ender.end(at('s-1'));
    await w.ender.idle();
    expect(w.disk.kept).toEqual([{ ...at('s-1'), tries: 1 }]);
    w.ender.stop(); // the spine unloads with the retry armed
    expect(w.disk.kept).toEqual([{ ...at('s-1'), tries: 1 }]);
    const next = world(['refused'], w.disk); // the next load
    await next.ender.idle();
    expect(next.calls).toEqual(['s-1 --end']);
    expect(next.timers.map((t) => t.ms), 'its ladder goes on from the rung it reached').toEqual([RELEASE_END_RETRY_MS[1]]);
    expect(next.disk.kept).toEqual([{ ...at('s-1'), tries: 2 }]);
    next.timers[0]!.run();
    await next.ender.idle();
    expect(next.disk.kept).toEqual([]);
  });

  // the L4 panel's scalpel-2#9: a spine that unloads while sminos is looked for leaves the end to its successor, which
  // replays it from what is kept; the old ender starts no `--end` of its own after it was stopped
  it('starts no call once stopped while sminos was being looked for', async () => {
    const calls: string[] = [];
    let found!: (cli: { path: string; env: Record<string, string> }) => void;
    const ender = startReleaseEnder({
      locate: () => new Promise((resolve) => (found = resolve)),
      call: async (_cli, session, end) => (calls.push(`${session}${end ? ' --end' : ''}`), 'done'),
      after: () => () => {},
      log: () => {},
    });
    ender.end(at('s-1'));
    for (let i = 0; i < 5 && found === undefined; i += 1) await Promise.resolve();
    ender.stop();
    found({ path: '/bin/sminos', env: {} });
    await ender.idle();
    expect(calls).toEqual([]);
  });
});
