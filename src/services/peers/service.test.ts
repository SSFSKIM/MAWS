// The machine's listing (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5; M1's "the service, with a fake
// clock"): when a read runs, held and not, over a clock this suite moves and reads it controls. What one run of the
// command answers, over a scripted command, is ./command.test.ts's.
import { afterEach, describe, expect, it } from 'vitest';
import { createPeersListingService, type ListingRead, type PeersClock, type PeersListingService, type RawRow } from './service';

/** A clock whose timers run only when the suite moves it, each in its time's order. */
class FakeClock implements PeersClock {
  t = 0;
  private timers: { at: number; run: () => void; live: boolean }[] = [];
  now = () => this.t;
  after = (ms: number, run: () => void) => {
    const timer = { at: this.t + ms, run, live: true };
    this.timers.push(timer);
    return () => void (timer.live = false);
  };
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      await settle();
      const due = this.timers.filter((timer) => timer.live && timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.t = due.at;
      due.live = false;
      due.run();
    }
    this.t = end;
    await settle();
  }
  pending(): number {
    return this.timers.filter((timer) => timer.live).length;
  }
}
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const LOCAL = '6d000000-0000-4000-8000-000000000001';
const row = (session: string, extra: Record<string, unknown> = {}): RawRow => ({ session, local: true, alias: 'a', machine: 'm', state: 'idle', kind: 'seat', origin: null, ...extra });
const ok = (rows: RawRow[]): ListingRead => ({ ok: true, readAt: 'now', sminos: '1.83.0', rows });

interface Run {
  at: number;
  args: readonly string[];
  answer(read: ListingRead): void;
  aborted: boolean;
}

let service: PeersListingService | null = null;
afterEach(() => service?.stop());

/** A service over the fake clock; each run waits until the suite answers it, unless `auto` gives the answer at once. */
function scene(options: { auto?: (args: readonly string[]) => ListingRead; stamp?: () => string; throws?: Error } = {}) {
  const clock = new FakeClock();
  const runs: Run[] = [];
  const logged: string[] = [];
  let stampValue = 'a';
  const made = createPeersListingService({
    home: Promise.resolve('/scratch/sminos'),
    shell: Promise.resolve({}),
    env: {},
    configHome: Promise.resolve('/scratch/claude'),
    clock,
    log: (line) => void logged.push(line),
    stamp: async () => options.stamp?.() ?? stampValue,
    read: (args, abort) =>
      new Promise<ListingRead | null>((resolve, reject) => {
        const run: Run = { at: clock.t, args, answer: resolve, aborted: false };
        runs.push(run);
        abort?.addEventListener('abort', () => {
          run.aborted = true;
          resolve(null); // the command ended
        });
        if (options.throws) reject(options.throws);
        else if (options.auto) resolve(options.auto(args));
      }),
  });
  service = made;
  const live = () => runs.filter((run) => run.args.join(' ') === 'list --org --json');
  return {
    clock,
    service: made,
    runs,
    logged,
    live,
    moveStamp: () => void (stampValue += 'x'),
    /** Answers the oldest unanswered live run. */
    async answer(read: ListingRead = ok([])) {
      await settle();
      const run = live().find((r) => !(r as Run & { done?: boolean }).done && !r.aborted) as (Run & { done?: boolean }) | undefined;
      if (run === undefined) throw new Error('no run to answer');
      run.done = true;
      run.answer(read);
      await settle();
    },
  };
}

describe('the service, held', () => {
  it('reads at a stamp signal though the kept listing is under ten seconds old, queues exactly one more for a turn end during it, and reads again five seconds after', async () => {
    const s = scene();
    s.service.hold('main');
    const first = s.service.listing();
    await s.answer();
    await first;
    expect(s.live()).toHaveLength(1); // t = 0
    await s.clock.advance(2_000);
    expect(s.live()).toHaveLength(1); // the stamp's baseline taken: no move yet
    s.moveStamp();
    await s.clock.advance(2_000); // t = 4 s: the kept listing is 4 s old
    expect(s.live()).toHaveLength(2);
    s.service.dirty('turn-ended');
    s.service.dirty('turn-ended');
    expect(s.live()).toHaveLength(2); // queued behind the running one, once however many signals
    await s.answer();
    expect(s.live()).toHaveLength(3); // the one queued
    await s.answer();
    await s.clock.advance(4_999);
    expect(s.live()).toHaveLength(3); // a queued read stood in for the trailing one
    await expect(s.service.listing()).resolves.toEqual(ok([]));
  });

  it('reads once more five seconds after a read the stamp started, and no more', async () => {
    const s = scene({ auto: () => ok([]) });
    s.service.hold('main');
    await s.clock.advance(2_000);
    s.moveStamp();
    await s.clock.advance(2_000);
    expect(s.live().map((run) => run.at)).toEqual([4_000]);
    await s.clock.advance(30_000);
    expect(s.live().map((run) => run.at)).toEqual([4_000, 9_000]);
  });

  it('reads an arrival at once, five seconds after, and once more fifteen seconds later while its session is in no row', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.hold('main');
    s.service.dirty('arrival', 'arrived-not-listed');
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 5_000, 20_000]);
  });

  it('stops after the trailing read for an arrival its rows hold', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.hold('main');
    s.service.dirty('arrival', LOCAL);
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 5_000]);
  });

  it('with the time signal off, finds a seat of another machine whose spawner is published late within three minutes, by reads every twenty seconds', async () => {
    let reads = 0;
    const seat = (spawner: string | null) => row('far-seat', { local: false, kind: 'seat', origin: { kind: 'sminos-spawn', spawnerSession: spawner } });
    const s = scene({ auto: () => ok([seat((reads += 1) <= 2 ? null : LOCAL)]) });
    s.service.hold('store'); // no interval: FV2's hold
    await s.service.listing();
    await s.clock.advance(180_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 20_000, 40_000]); // null, null, published: no read after
  });

  it('stops the twenty-second reads three minutes after a null spawner was first seen, for one never published', async () => {
    const s = scene({ auto: () => ok([row('far-seat', { local: false, kind: 'seat', origin: { kind: 'sminos-spawn', spawnerSession: null } })]) });
    s.service.hold('store');
    await s.service.listing();
    await s.clock.advance(600_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 20_000, 40_000, 60_000, 80_000, 100_000, 120_000, 140_000, 160_000, 180_000]); // nine after the first
  });

  it('reads on the time signal, 120 seconds after the last read ended, for a hold that asks for it', async () => {
    const s = scene({ auto: () => ok([]) });
    s.service.hold('main', { interval: true });
    await s.service.listing();
    await s.clock.advance(300_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 120_000, 240_000]);
  });

  it('says a failed read and the next good one each changed, and an unchanged one not', async () => {
    const answers: ListingRead[] = [ok([row(LOCAL)]), { ok: false, why: 'failed', detail: 'x' }, ok([row(LOCAL)]), ok([row(LOCAL)])];
    const s = scene({ auto: () => answers.shift()! });
    let changed = 0;
    s.service.onChanged(() => void (changed += 1));
    s.service.hold('main');
    for (let i = 0; i < 4; i += 1) {
      s.service.dirty('turn-ended');
      await s.clock.advance(1);
    }
    expect(s.live()).toHaveLength(4);
    expect(changed).toBe(3); // the first, the failure, the recovery
  });
});

describe('the service, asked', () => {
  it('answers an ask from a kept listing under ten seconds old, and reads for one older', async () => {
    const s = scene({ auto: () => ok([]) });
    await s.service.listing();
    await s.clock.advance(9_000);
    await s.service.listing();
    expect(s.live()).toHaveLength(1);
    await s.clock.advance(1_000);
    await s.service.listing();
    expect(s.live()).toHaveLength(2);
  });

  it('answers a fresh read asked while a read runs from a read started after the ask', async () => {
    const s = scene();
    const first = s.service.listing();
    const fresh = s.service.fresh();
    await s.answer(ok([row('before')]));
    expect(await first).toEqual(ok([row('before')]));
    expect(s.live()).toHaveLength(2);
    await s.answer(ok([row('after')]));
    expect(await fresh).toEqual(ok([row('after')]));
  });

  it('reads a fresh read with no hold and leaves nothing running', async () => {
    const s = scene({ auto: () => ok([]) });
    await s.service.fresh();
    expect(s.live()).toHaveLength(1);
    expect(s.clock.pending()).toBe(0);
    await s.clock.advance(600_000);
    expect(s.live()).toHaveLength(1);
  });

  it('runs no command while nobody holds it, signals and the stamp included, and none after the last release', async () => {
    const s = scene({ auto: () => ok([row('far-seat', { local: false, kind: 'seat', origin: { kind: 'sminos-spawn', spawnerSession: null } })]) });
    s.service.dirty('turn-ended');
    s.service.dirty('arrival', 'x');
    s.moveStamp();
    await s.clock.advance(300_000);
    expect(s.runs).toHaveLength(0);
    const release = s.service.hold('main', { interval: true });
    await s.service.listing(); // a dirty mark: the ask reads
    expect(s.live()).toHaveLength(1);
    release();
    s.moveStamp();
    await s.clock.advance(600_000);
    expect(s.live()).toHaveLength(1);
    expect(s.clock.pending()).toBe(0);
  });

  it('reads the history at most once in ten minutes', async () => {
    const s = scene({ auto: () => ok([]) });
    await s.service.history();
    await s.service.history();
    await s.clock.advance(599_000);
    await s.service.history();
    expect(s.runs.filter((run) => run.args.includes('retired'))).toHaveLength(1);
    expect(s.runs[0]!.args).toEqual(['list', '--org', '--state', 'retired', '--json']);
    await s.clock.advance(1_000);
    await s.service.history();
    expect(s.runs.filter((run) => run.args.includes('retired'))).toHaveLength(2);
  });

  it('keeps a failed history read for the ten minutes too, while the live listing reads', async () => {
    const failed: ListingRead = { ok: false, why: 'failed', detail: 'sminos could not list the sessions (exit 1).' };
    const s = scene({ auto: (args) => (args.includes('retired') ? failed : ok([])) });
    expect(await s.service.history()).toEqual(failed);
    await s.service.listing();
    await s.clock.advance(30_000);
    expect(await s.service.history()).toEqual(failed);
    expect(s.runs.filter((run) => run.args.includes('retired'))).toHaveLength(1);
    await s.clock.advance(570_000);
    await s.service.history();
    expect(s.runs.filter((run) => run.args.includes('retired'))).toHaveLength(2);
  });

  it('answers a fixed reason for a read that threw, and logs its kind alone', async () => {
    const s = scene({ throws: new Error('spawn /Users/someone/plugin/bin/sminos EACCES') });
    const read = await s.service.listing();
    expect(read).toEqual({ ok: false, why: 'failed', detail: 'MAWS could not run sminos.' });
    expect(s.logged).toEqual(['peers: `sminos list --org --json` could not be run (Error)']); // the kind, never its words
  });
});

// The branch's closing review (scalpel-2#2, #3, #4, #6): a hold retaken, an arrival heard unheld, the trailing read's
// timing, and a read nobody awaits at the last release.
describe('the service, across holds', () => {
  it('reads at the first ask after a hold retaken within ten seconds when the records moved while nobody held it, and not when they did not', async () => {
    const s = scene({ auto: () => ok([]) });
    let release = s.service.hold('main', { interval: true });
    await s.service.listing();
    await s.clock.advance(2_000);
    release();
    await s.clock.advance(1_000);
    release = s.service.hold('main', { interval: true });
    await s.service.listing();
    expect(s.live().map((run) => run.at)).toEqual([0]); // nothing moved: the kept listing answers
    release();
    s.moveStamp();
    await s.clock.advance(1_000);
    s.service.hold('main', { interval: true });
    await s.service.listing();
    expect(s.live().map((run) => run.at)).toEqual([0, 4_000]);
    await s.clock.advance(60_000);
    expect(s.live()).toHaveLength(2); // the ask's read saw the move: no stamp read after it
  });

  it('replays an arrival heard while nobody held it at the next hold: a read then, five seconds after, and fifteen more', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.dirty('arrival', 'arrived-not-listed'); // handed on before main's hold, as a daemon that streams again is
    await s.clock.advance(100);
    s.service.hold('main', { interval: true });
    await s.service.listing(); // main's ask joins the replayed read
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([100, 5_100, 20_100]);
  });

  it('does not replay an arrival heard longer ago than its follow-ups would have lasted', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.dirty('arrival', 'arrived-not-listed');
    await s.clock.advance(20_000);
    s.service.hold('main', { interval: true });
    await s.service.listing(); // the dirty mark: the ask reads
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([20_000]);
  });

  it('puts back a trailing read due soon for an earlier read, so an arrival read just before it still gets its own five seconds later', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.hold('main');
    await s.clock.advance(2_000);
    s.moveStamp();
    await s.clock.advance(2_000); // the stamp's read at 4 s: its trailing one due at 9 s
    await s.clock.advance(4_900);
    s.service.dirty('arrival', 'arrived-not-listed'); // read at 8.9 s
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([4_000, 8_900, 13_900, 28_900]);
  });

  it('lets no read that happens to run sooner stand in for an arrival’s trailing one', async () => {
    const s = scene({ auto: () => ok([row(LOCAL)]) });
    s.service.hold('main');
    s.service.dirty('arrival', 'arrived-not-listed');
    await s.clock.advance(1_000);
    s.service.dirty('turn-ended');
    await s.clock.advance(60_000);
    expect(s.live().map((run) => run.at)).toEqual([0, 1_000, 5_000, 20_000]);
  });

  it('ends a read nobody awaits at the last release, and leaves the listing dirty for the next ask', async () => {
    const s = scene();
    const release = s.service.hold('main', { interval: true });
    const first = s.service.listing();
    await s.answer();
    await first;
    s.moveStamp();
    await s.clock.advance(2_000); // the stamp's read, still running
    expect(s.live()).toHaveLength(2);
    release();
    await settle();
    expect(s.live()[1]!.aborted).toBe(true);
    expect(s.clock.pending()).toBe(0);
    const asked = s.service.listing(); // 2 s old, but dirty
    await settle();
    expect(s.live()).toHaveLength(3);
    await s.answer(ok([row(LOCAL)]));
    await expect(asked).resolves.toEqual(ok([row(LOCAL)]));
  });

  it('lets a read an ask awaits run to its end past the last release', async () => {
    const s = scene();
    const release = s.service.hold('main', { interval: true });
    const asked = s.service.listing();
    await settle();
    release();
    await settle();
    expect(s.live()[0]!.aborted).toBe(false);
    await s.answer(ok([row(LOCAL)]));
    await expect(asked).resolves.toEqual(ok([row(LOCAL)]));
  });
});
