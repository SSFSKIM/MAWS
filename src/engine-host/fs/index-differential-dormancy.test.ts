// The transcript index's differential suite, M2's share (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §9: "M2 adds: dormancy and the cache"): a follow under the shadow check goes dormant, is changed while it sleeps,
// wakes, and answers every read as the log does. The rows that fail after the epoch moved (one retry, no reload) and the
// epoch moving twice (not ready) are index-differential-reloads.test.ts's; an eviction attempted between a request and
// its wake is index-dormancy.test.ts's, through the service. Synthetic content only.
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId, EventId, MessageUuid } from '@shared/graph/ids';
import { changedRow, compared, coverIndexSources, joinLines, LONG_WINDOW, TestReader, until, withAndWithoutCache } from '../../../test/support/index-differential';
import { shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { longTranscript, LONG_SESSION } from '../../../test/support/long-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { Follow, QuietFollow, SNAPSHOT_WAIT_MS } from './follow';
import { FollowLog } from './follow-log';
import { PageCache } from './page-cache';
import { PAGE_CACHE_BYTES } from './service';

coverIndexSources('dormancy');

const TURN = 5; // lines a turn of longTranscript
const ALL = longTranscript(40);
const head = (turns: number) => joinLines(ALL.slice(0, turns * TURN));
const turns = (from: number, to: number) => joinLines(ALL.slice(from * TURN, to * TURN)); // turns from+1 to `to`

withAndWithoutCache('dormancy (the differential suite, M2)', () => {
  const startOn = async (bytes: Buffer, options: Parameters<typeof shadowFollow>[1] | object = {}) => {
    const reader = new TestReader(bytes);
    const follow = shadowFollow(reader, { sessionId: LONG_SESSION, window: LONG_WINDOW, ...options });
    await follow.started;
    return { reader, follow };
  };

  it.each([
    ['a small append', 1],
    ['a large append', 24],
  ] as const)('%s while dormant: the wake reads it on, and every answer after is the log\'s', async (_name, more) => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12));
      await walkAnswers(follow, { cursors: 30, pages: 10 });
      expect(follow.sleep()).toBe(true);
      expect(follow.rest).toBe('dormant');
      reader.inner.append(turns(12, 12 + more));
      await follow.poke(); // a dormant follow is poked by nothing: this reads nothing
      expect(follow.transcriptIndex!.occurrences).toBe(follow.log.length);
      const before = follow.log.length;
      await follow.wake();
      expect(follow.rest).toBe('awake');
      expect(follow.log.length).toBeGreaterThan(before);
      await walkAnswers(follow, { cursors: 40, pages: 20 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('while a large catch-up is held mid-read: a page below the dormant end, the seam and a seek found below it answer at once; the same three in the suffix, and the newest window, wait', async () => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(14));
      const newest = await follow.snapshot();
      const cursor = newest.earlier!;
      follow.sleep();
      const end = reader.inner.size;
      reader.inner.append(turns(14, 40));
      reader.holdFrom(end);
      const waited: string[] = [];
      const window = follow.snapshot().then((page) => (waited.push('newest'), page)); // wakes it
      await until(() => reader.waiting > 0);
      expect(follow.rest).toBe('waking');
      // below the dormant end: answered now, and compared with the log's
      expect((await follow.snapshot({ before: cursor })).events.length).toBeGreaterThan(0);
      expect(await follow.seamCursor(['u6', 'u30'] as MessageUuid[])).toMatch(/^history-seam:/);
      expect((await follow.snapshot({ before: cursor, seek: 'u2' as MessageUuid })).sought).toBeDefined();
      // in the suffix: they wait for the wake
      const suffixSeam = follow.seamCursor(['u30'] as MessageUuid[]).then((seam) => (waited.push('seam'), seam));
      const suffixSeek = follow.snapshot({ before: cursor, seek: 'u30' as MessageUuid }).then((page) => (waited.push('seek'), page));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(waited).toEqual([]);
      reader.release();
      const [page, seam, sought] = await Promise.all([window, suffixSeam, suffixSeek]);
      expect(follow.rest).toBe('awake');
      expect(page.events.some((event) => event.id === 'u40')).toBe(true);
      expect(seam).toMatch(/^history-seam:/);
      expect(sought.sought).toBeDefined();
      await walkAnswers(follow, { cursors: 30, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // IX-14: the oracle is told of a holder change when the index replays it. A follow kept awake and told the same calls
  // at the wake's moment, after the wake's own poke, delivers the same events in the same order
  it.each([[['refold']], [['poke']], [['refold', 'poke']], [['poke', 'refold']], [['poke', 'refold', 'poke']], [['refold', 'refold']]] as const)('holder changes while dormant (%j) are owed and replayed at the wake, each as the call it was', async (calls) => {
    const result = await compared(async () => {
      const bytes = head(10);
      let holders = 1; // live: no exit supplied at the first read
      const { follow } = await startOn(bytes, { holders: () => holders });
      const oracle = new Follow({ appSessionId: 'app-oracle' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, holders: () => holders, reader: new TestReader(bytes) });
      await oracle.started;
      follow.sleep();
      for (const call of calls) {
        holders = call === 'refold' ? 0 : 1;
        await follow.holderChanged(call === 'refold');
      }
      expect(follow.log.length).toBe(oracle.log.length); // owed, nothing done
      await follow.wake();
      await oracle.poke();
      for (const call of calls) await oracle.holderChanged(call === 'refold');
      expect(JSON.stringify(follow.log)).toBe(JSON.stringify(oracle.log));
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
      oracle.stop();
    });
    expect(result.diffs).toBe(0);
  });

  it.each(['replaced', 'shrunk', 'gone, then back'] as const)('the file %s while dormant: the wake rebuilds, or finds none, and every answer after is the log\'s under the rule for the lost', async (change) => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(16));
      await walkAnswers(follow, { cursors: 30, pages: 10 });
      follow.sleep();
      if (change === 'replaced') reader.inner.replace(Buffer.from(head(16).toString('utf8').replace('reply 3 ', 'reply 3 changed ')));
      else if (change === 'shrunk') reader.inner.truncate(head(11).length);
      else reader.inner.remove();
      await follow.wake();
      expect(follow.rest).toBe('awake');
      const reloads = (follow as unknown as { follower: { epoch: number } }).follower.epoch;
      if (change === 'gone, then back') {
        expect(reloads).toBe(0); // no file: nothing changes, and placement still answers
        expect((await follow.snapshot()).events.length).toBeGreaterThan(0);
        reader.inner.replace(head(16));
        await follow.poke();
      } else expect(reloads).toBe(1);
      if (change === 'shrunk') expect(follow.transcriptIndex!.lost).toBeGreaterThan(0);
      if (change === 'replaced') expect(follow.transcriptIndex!.lost).toBe(1); // a3's row changed; every other row byte for byte
      await walkAnswers(follow, { cursors: 30, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  it('a wake whose stat fails is not left waking: the follow is awake, answers, and its next poke reads on', async () => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12));
      follow.sleep();
      reader.inner.append(turns(12, 14));
      reader.failStats(1);
      await follow.wake();
      expect(follow.rest).toBe('awake');
      await follow.poke();
      expect((await follow.snapshot()).events.some((event) => event.id === 'u14')).toBe(true);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  it('a request wakes a dormant follow, and a release during a page read lets nothing into the cache', async () => {
    const cache = new PageCache(PAGE_CACHE_BYTES);
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(20), { cache });
      const newest = await follow.snapshot();
      follow.sleep();
      const id = (follow as unknown as { indexed: { cacheId: number } }).indexed.cacheId;
      expect(cache.heldBy(id)).toBe(0); // its entries went at its release
      // the wake's stat held, so the page is read while the follow is waking (an in-memory file otherwise wakes within a
      // few microtasks, before the page's first row is read)
      const stats = reader as unknown as { stat: () => Promise<{ ino: number; size: number } | null> };
      const stat = stats.stat.bind(reader);
      let statHeld: (() => void) | null = null;
      stats.stat = async () => {
        stats.stat = stat;
        await new Promise<void>((resolve) => (statHeld = resolve));
        return stat();
      };
      const older = await follow.snapshot({ before: newest.earlier! }); // below the dormant end: woken by it, answered at once
      expect(older.events.length).toBeGreaterThan(0);
      expect(follow.rest).toBe('waking');
      statHeld!();
      await until(() => follow.rest === 'awake');
      expect(cache.heldBy(id)).toBe(0); // what a waking follow read was not kept
      await follow.snapshot({ before: newest.earlier! }); // awake: what it reads is kept
      const held = cache.heldBy(id);
      reader.hold();
      const reading = follow.snapshot({ before: older.earlier! as EventId });
      await until(() => reader.waiting > 0);
      follow.sleep(); // released while that page is read
      reader.release();
      expect((await reading).events.length).toBeGreaterThan(0);
      expect(cache.heldBy(id)).toBe(0); // what the page read went nowhere: the follow is dormant
      expect(held).toBeGreaterThan(0);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // the panel's sweep#2: a sleep asked while the follower's queue holds work goes after that work; a poke or a holder
  // change queued behind it finds the follow dormant when it runs, and is let go or owed as one told while dormant is
  it('a sleep behind queued work: dormant after it, and what is queued behind it is let go or owed, never run dormant', async () => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12));
      reader.inner.append(turns(12, 13));
      reader.hold();
      const poked = follow.poke(); // its read held
      await until(() => reader.waiting > 0);
      const confirmed: string[] = [];
      expect(follow.sleep(() => (confirmed.push('asked'), true))).toBe(true);
      expect(follow.rest).toBe('awake'); // not under the read
      const behind = [follow.poke(), follow.holderChanged(true), follow.holderChanged(false)];
      reader.release();
      await poked;
      await Promise.all(behind);
      expect(follow.rest).toBe('dormant');
      expect(confirmed).toEqual(['asked']);
      expect(follow.transcriptIndex!.occurrences).toBe(follow.log.length); // the appended turn read before it slept
      const told = (follow as unknown as { follower: { told: { t: string; call?: string }[] } }).follower.told;
      expect(told.map((item) => item.call ?? item.t)).toEqual(['refold', 'poke']); // owed, in order; the poke let go
      await follow.wake();
      expect(follow.rest).toBe('awake');
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  it('a sleep behind queued work that its owner no longer wants when the work is through stays awake', async () => {
    const { reader, follow } = await startOn(head(12));
    reader.inner.append(turns(12, 13));
    reader.hold();
    const poked = follow.poke();
    await until(() => reader.waiting > 0);
    expect(follow.sleep(() => false)).toBe(true);
    reader.release();
    await poked;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(follow.rest).toBe('awake');
    follow.stop();
  });

  // the panel's scalpel-1#3: the agent listing is brought up to date before any wake work that maps records (an append,
  // a reload of a replaced or shrunk file, an owed re-fold), and not waited on by a wake that maps nothing
  it.each([
    ['unchanged', [], false],
    ['unchanged', ['poke'], false],
    ['unchanged', ['refold'], false], // nothing held back, nothing appended: the re-fold maps no row (R3's fast path)
    ['appended', [], true],
    ['replaced', [], true],
    ['shrunk', [], true],
  ] as const)('a wake of a file %s, owing %j, catches the listing up first: %s', async (change, owed, prepared) => {
    const order: string[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12), { prepareWake: () => (order.push('prepare'), Promise.resolve()) });
      follow.sleep();
      for (const call of owed) await follow.holderChanged(call === 'refold');
      if (change === 'appended') reader.inner.append(turns(12, 13));
      else if (change === 'replaced') reader.inner.replace(Buffer.from(head(12).toString('utf8').replace('reply 3 ', 'reply 3 changed ')));
      else if (change === 'shrunk') reader.inner.truncate(head(10).length);
      const before = follow.transcriptIndex!.occurrences;
      const reads = reader.inner as unknown as { read: (offset: number, length: number) => Promise<Buffer> };
      const read = reads.read.bind(reads);
      reads.read = (offset, length) => (order.push('read'), read(offset, length));
      await follow.wake();
      expect(order.includes('prepare')).toBe(prepared);
      if (prepared) expect(order.indexOf('prepare')).toBeLessThan(order.indexOf('read'));
      if (change !== 'unchanged') expect(follow.transcriptIndex!.occurrences).toBeGreaterThanOrEqual(before);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // the confirming review's R4: a page read begun while awake that fails B-8 after the follow went dormant does not make
  // the follower read the file then (B-10); the forced sync it asks for is owed to the wake, which makes it with the rest
  it('a page read that fails its check after the follow went dormant: no read until the wake, which reloads', async () => {
    const wakes: { kind: string; cause: string | null }[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(20), { cache: undefined, onWake: (wake: { kind: string; cause: string | null }) => wakes.push({ kind: wake.kind, cause: wake.cause }) });
      const at = Math.floor(follow.log.length / 2);
      reader.hold();
      const asked = follow.indexSnapshot({ before: follow.log[at]!.id }); // its rows' read held
      await until(() => reader.waiting > 0);
      expect(follow.sleep()).toBe(true);
      expect(follow.rest).toBe('dormant');
      reader.inner.rewrite(Buffer.from(head(20).toString('utf8').replaceAll('reply ', 'Reply '))); // every row changed, in place
      reader.release();
      expect(await asked).toBeNull(); // not ready
      const epoch = () => (follow as unknown as { follower: { epoch: number } }).follower.epoch;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(epoch()).toBe(0); // nothing read while dormant
      expect(follow.rest).toBe('dormant');
      await follow.wake();
      expect(epoch()).toBe(1); // the owed forced sync, at the wake
      expect(wakes).toEqual([{ kind: 'rebuild', cause: 'changed' }]);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // wave C's review of R4: a reload owed for the current epoch is the wake's first sync, forced, so rows appended while
  // dormant are read by that reload from the file as it now stands and never folded as an append against a prefix a page
  // already proved changed. With no file at the wake, the reload stays owed to the next sync
  it.each(['appended', 'appended, then no file at the wake'] as const)('a page read that fails its check while dormant, then rows %s: the wake reloads first and reads nothing as an append', async (then) => {
    const wakes: { kind: string; cause: string | null }[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(20), { cache: undefined, onWake: (wake: { kind: string; cause: string | null }) => wakes.push({ kind: wake.kind, cause: wake.cause }) });
      const at = Math.floor(follow.log.length / 2);
      reader.hold();
      const asked = follow.indexSnapshot({ before: follow.log[at]!.id });
      await until(() => reader.waiting > 0);
      expect(follow.sleep()).toBe(true);
      const size = reader.inner.size;
      reader.inner.rewrite(Buffer.from(head(20).toString('utf8').replaceAll('reply ', 'Reply '))); // every row changed, in place
      reader.release();
      expect(await asked).toBeNull();
      reader.inner.append(turns(20, 22)); // then rows appended, same inode
      const offsets: number[] = [];
      const reads = reader.inner as unknown as { read: (offset: number, length: number) => Promise<Buffer> };
      const read = reads.read.bind(reads);
      reads.read = (offset, length) => (offsets.push(offset), read(offset, length));
      if (then === 'appended, then no file at the wake') {
        reader.inner.remove();
        await follow.wake();
        expect(wakes).toEqual([{ kind: 'absent', cause: null }]);
        reader.inner.rewrite(Buffer.concat([Buffer.from(head(20).toString('utf8').replaceAll('reply ', 'Reply ')), turns(20, 22)]));
        await follow.poke();
      } else {
        await follow.wake();
        expect(wakes).toEqual([{ kind: 'rebuild', cause: 'changed' }]);
      }
      expect(offsets).not.toContain(size); // the appended rows were never read on from the old cursor
      expect(follow.log.some((event) => event.id.startsWith('u22'))).toBe(true);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // the confirming review's R3 and R9: each sync of a wake (its own, then each owed call's) catches the listing up against
  // the stat it uses, and the wake reports the outcome of the last of them
  it.each([
    ['poke', 'appended', 'caught-up'],
    ['poke', 'a stat that throws', 'failed'],
    ['refold', 'appended', 'caught-up'],
    ['refold', 'a stat that throws', 'failed'],
  ] as const)('a wake whose own stat finds the file unchanged and whose owed %s finds it %s: prepared against that call\'s stat, and reported as %s', async (call, then, kind) => {
    const order: string[] = [];
    const wakes: string[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12), { prepareWake: () => (order.push('prepare'), Promise.resolve()), onWake: (wake: { kind: string }) => wakes.push(wake.kind) });
      follow.sleep();
      await follow.holderChanged(call === 'refold'); // an owed call
      const stats = reader as unknown as { stat: () => Promise<{ ino: number; size: number } | null> };
      const stat = stats.stat.bind(reader);
      let n = 0;
      stats.stat = async () => {
        n += 1;
        if (n === 2 && then === 'a stat that throws') throw new Error('a stat that fails');
        const found = await stat();
        if (n === 1 && then === 'appended') reader.inner.append(turns(12, 13)); // after the wake's own stat
        return found;
      };
      const reads = reader.inner as unknown as { read: (offset: number, length: number) => Promise<Buffer> };
      const read = reads.read.bind(reads);
      reads.read = (offset, length) => (order.push('read'), read(offset, length));
      await follow.wake();
      stats.stat = stat;
      if (then === 'appended') {
        expect(order[0]).toBe('prepare');
        expect(order).toContain('read');
      }
      await follow.poke();
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(wakes).toEqual([kind]);
    expect(result.diffs).toBe(0);
  });

  // M4a (IX-29), closing wave C's tracker row on a page invalidation queued while waking: a page whose check fails while
  // the wake's own stat is still out asks for a reload that runs after the wake. The wake found the file unchanged and
  // mapped nothing, so the listing was not caught up since the follow slept, and that reload waits on it before it maps
  it('a page check that fails while the follow is waking: the reload it asks for waits on the agent listing first', async () => {
    let listing: (() => void) | null = null;
    let prepared = 0;
    const wakes: string[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(20), {
        cache: undefined,
        prepareWake: () => {
          prepared += 1;
          return new Promise<void>((resolve) => (listing = resolve));
        },
        onWake: (wake: { kind: string }) => wakes.push(wake.kind),
      });
      const epoch = () => (follow as unknown as { follower: { epoch: number } }).follower.epoch;
      const at = Math.floor(follow.log.length / 2);
      expect(follow.sleep()).toBe(true);
      const stats = reader as unknown as { stat: () => Promise<{ ino: number; size: number } | null> };
      const stat = stats.stat.bind(reader);
      let statHeld: (() => void) | null = null;
      stats.stat = async () => {
        stats.stat = stat; // the wake's own stat waits; every later one passes
        await new Promise<void>((resolve) => (statHeld = resolve));
        return stat();
      };
      const waking = follow.wake();
      await until(() => statHeld !== null);
      expect(follow.rest).toBe('waking');
      reader.hold();
      const asked = follow.indexSnapshot({ before: follow.log[at]!.id }); // its rows' read held
      await until(() => reader.waiting > 0);
      reader.inner.rewrite(Buffer.from(head(20).toString('utf8').replaceAll('reply ', 'Reply '))); // every row changed, in place
      reader.release();
      expect(await asked).toBeNull(); // not ready: its check failed, and a reload is asked for
      statHeld!();
      await waking;
      expect(wakes).toEqual(['hit']); // the same inode and size: nothing read, nothing mapped
      await until(() => prepared > 0);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(epoch()).toBe(0); // the reload waits on the listing
      listing!();
      await until(() => epoch() === 1);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // the panel's sweep#5: an awake follow too. A page whose check fails asks for a reload, which maps the file's rows
  // again, a child's `Agent` result among them: it waits on the agent listing first, as a wake's reload does, so the
  // child's meta is there when the mapping looks it up
  it('a page check that fails while the follow is awake: the reload it asks for waits on the agent listing first', async () => {
    let listing: (() => void) | null = null;
    let prepared = 0;
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(20), {
        cache: undefined,
        prepareWake: () => {
          prepared += 1;
          return new Promise<void>((resolve) => (listing = resolve));
        },
      });
      const epoch = () => (follow as unknown as { follower: { epoch: number } }).follower.epoch;
      expect(follow.rest).toBe('awake');
      reader.inner.rewrite(Buffer.from(head(20).toString('utf8').replaceAll('reply ', 'Reply '))); // every row changed, in place
      expect(await follow.indexSnapshot({ before: follow.log[Math.floor(follow.log.length / 2)]!.id })).toBeNull(); // its check failed
      await until(() => prepared > 0);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(epoch()).toBe(0); // the reload waits on the listing
      listing!();
      await until(() => epoch() === 1);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // M4a (IX-29), closing wave C's tracker row on a final absent drain: the outcome is the last look at the file's, so a wake
  // that reloaded a replaced file and then, at an owed call's stat, found no file is `absent`, not a ready rebuild
  it('a wake that reloads a replaced file and then finds no file at an owed call is absent, not a rebuild', async () => {
    const wakes: { kind: string; cause: string | null }[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12), { onWake: (wake: { kind: string; cause: string | null }) => wakes.push({ kind: wake.kind, cause: wake.cause }) });
      const epoch = () => (follow as unknown as { follower: { epoch: number } }).follower.epoch;
      expect(follow.sleep()).toBe(true);
      await follow.holderChanged(false); // an owed poke
      reader.inner.replace(Buffer.from(head(12).toString('utf8').replace('reply 3 ', 'reply 3 changed ')));
      const stats = reader as unknown as { stat: () => Promise<{ ino: number; size: number } | null> };
      const stat = stats.stat.bind(reader);
      stats.stat = async () => (epoch() > 0 ? null : stat()); // once the reload has swapped the rows, the file is gone
      await follow.wake();
      expect(epoch()).toBe(1);
      expect(wakes).toEqual([{ kind: 'absent', cause: null }]);
      stats.stat = stat;
      await follow.poke();
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // M4a's review: a sleep asked with a poke, its drain held at the poke's stat, is still pending (`sleeping`), so a second
  // release asks no second sleep; once dormant, a holder change told then is made at the wake (IX-14), and the wake does
  // not put the follow back to sleep
  it('a sleep pending behind a held stat stays asked: a second release adds none, and a holder change told while dormant is made at the wake', async () => {
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12));
      const told = () => (follow as unknown as { follower: { told: { t: string; call?: string }[] } }).follower.told;
      const stats = reader as unknown as { stat: () => Promise<{ ino: number; size: number } | null> };
      const stat = stats.stat.bind(reader);
      let statHeld: (() => void) | null = null;
      stats.stat = async () => {
        stats.stat = stat;
        await new Promise<void>((resolve) => (statHeld = resolve));
        return stat();
      };
      const poked = follow.poke();
      expect(follow.sleep()).toBe(true); // told with the poke, before its drain starts
      await until(() => statHeld !== null);
      expect(follow.sleeping).toBe(true); // still pending while the poke's stat is out
      expect(follow.sleep()).toBe(true); // a second release
      expect(told().filter((item) => item.t === 'sleep')).toHaveLength(1);
      statHeld!();
      await poked;
      await until(() => follow.rest === 'dormant');
      expect(follow.sleeping).toBe(false);
      await follow.holderChanged(false); // owed
      let statted = 0;
      stats.stat = async () => ((statted += 1), stat());
      await follow.wake();
      expect(follow.rest).toBe('awake');
      expect(told()).toEqual([]);
      expect(statted).toBe(2); // the wake's own sync, then the owed holder call's
      stats.stat = stat;
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // M4a's review: the old wake took a rejected first stat as no stat and let its sync stat again; the drain keeps that one
  // retry for a wake's first stat (not a null stat, not a poke's), so a passing rejection still catches the wake up
  it('a wake whose first stat is rejected once stats again and catches up', async () => {
    const wakes: { kind: string; cause: string | null }[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12), { onWake: (wake: { kind: string; cause: string | null }) => wakes.push({ kind: wake.kind, cause: wake.cause }) });
      follow.sleep();
      reader.inner.append(turns(12, 14));
      reader.failStats(1);
      await follow.wake();
      expect(wakes).toEqual([{ kind: 'caught-up', cause: null }]);
      expect(follow.log.some((event) => event.id === 'u14')).toBe(true);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
  });

  // the panel's scalpel-5#4: a wake whose sync did not complete read nothing it could answer from, so it is no hit
  it.each([
    ['a stat that fails on every attempt', 'failed', null],
    ['every read cut short', 'failed', 'interrupted'],
  ] as const)('a wake with %s says so (%s), never a hit', async (what, kind, cause) => {
    const wakes: { kind: string; cause: string | null }[] = [];
    const result = await compared(async () => {
      const { reader, follow } = await startOn(head(12), { onWake: (wake: { kind: string; cause: string | null }) => wakes.push({ kind: wake.kind, cause: wake.cause }) });
      follow.sleep();
      reader.inner.append(turns(12, 14));
      if (what === 'a stat that fails on every attempt') reader.failStats(2); // the wake's and the sync's
      else reader.cut(1, 100);
      await follow.wake();
      expect(follow.rest).toBe('awake'); // never left waking: its next poke reads on
      reader.failStats(0);
      reader.cut(1, 0);
      (reader as unknown as { cuts: Set<number> }).cuts.clear();
      await follow.poke();
      expect((await follow.snapshot()).events.some((event) => event.id === 'u14')).toBe(true);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(wakes).toEqual([{ kind, cause }]);
    expect(result.diffs).toBe(0);
  });
});

describe("what enters the cache (§5): a first read's newest window, then what is delivered", () => {
  it('a first read puts only its newest window, at its end; once through, what it delivers goes in as it passes', async () => {
    const reader = new TestReader(head(30));
    const cache = new PageCache(PAGE_CACHE_BYTES);
    const follow = new QuietFollow({ appSessionId: 'app-fill' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, index: true, cache, window: LONG_WINDOW, reader });
    await follow.started;
    const id = (follow as unknown as { indexed: { cacheId: number } }).indexed.cacheId;
    const index = follow.transcriptIndex!;
    const page = await follow.snapshot(); // waits for the window's priming: answered from the cache
    const window = page.events.map((event) => index.position(event.id)!);
    const held = () => cache.order().map((key) => key - id * 0x1_0000_0000);
    // the newest window, with the turn before it that placement sized, and nothing older: nothing the first read mapped
    // (an occurrence with no row is decoded from its form alone and never cached)
    for (const p of window.filter((p) => index.sourceOf(p) !== null)) expect(held()).toContain(p);
    expect(held().length).toBeGreaterThan(0);
    expect(Math.min(...held())).toBeGreaterThanOrEqual(index.occurrences - 3 * window.length);
    const before = index.occurrences;
    reader.inner.append(turns(30, 32));
    await follow.poke();
    const added = Array.from({ length: index.occurrences - before }, (_, i) => before + i);
    expect(added.length).toBeGreaterThan(0);
    for (const p of added) expect(held()).toContain(p); // delivered after the first read: put as it passed
    follow.stop();
  });
});

describe('a priming the file holds up (§5; M2b, from M2\'s review)', () => {
  it('holds the first page no longer than SNAPSHOT_WAIT_MS, and no later page at all: each is read and answered uncached, as the log answers it', async () => {
    const reader = new TestReader(head(30));
    reader.holdFrom(1); // the first read's one read is at 0; every row read after it, the priming's, waits
    const follow = new QuietFollow({ appSessionId: 'app-prime-held' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, index: true, cache: new PageCache(PAGE_CACHE_BYTES), window: LONG_WINDOW, reader });
    const oracle = new Follow({ appSessionId: 'app-prime-oracle' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, reader: new TestReader(head(30)) });
    try {
      await Promise.all([follow.started, oracle.started]);
      await until(() => reader.waiting > 0); // the priming is held
      reader.open(); // reads begun from now pass; the priming's stay held
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let answered = false;
      const page = follow.snapshot().then((answer) => ((answered = true), answer));
      await vi.advanceTimersByTimeAsync(SNAPSHOT_WAIT_MS - 1);
      expect(answered).toBe(false); // it waits for the priming, up to the bound
      await vi.advanceTimersByTimeAsync(1);
      for (let i = 0; i < 100 && !answered; i++) await new Promise((resolve) => setImmediate(resolve));
      expect(answered).toBe(true);
      expect(JSON.stringify(await page)).toBe(JSON.stringify(await oracle.snapshot()));
      expect(reader.waiting).toBeGreaterThan(0); // the priming is still held: the answer read its rows itself
      // a priming that already outlasted one wait is not waited for again while it stays held: the next page is answered
      // with no time passing
      let again = false;
      const next = follow.snapshot().then((answer) => ((again = true), answer));
      for (let i = 0; i < 100 && !again; i++) await new Promise((resolve) => setImmediate(resolve));
      expect(again).toBe(true);
      expect(JSON.stringify(await next)).toBe(JSON.stringify(await oracle.snapshot()));
    } finally {
      vi.useRealTimers();
      reader.release();
      follow.stop();
      oracle.stop();
    }
  });
});

describe("an answer asked while the newest window's priming runs is cut when it is asked (§6, Order)", () => {
  const primingHeld = async (appSessionId: string) => {
    const reader = new TestReader(head(30));
    reader.holdFrom(1); // the first read's one read is at 0; the priming's row reads wait
    const follow = new QuietFollow({ appSessionId: appSessionId as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, index: true, cache: new PageCache(PAGE_CACHE_BYTES), window: LONG_WINDOW, reader });
    await follow.started;
    await until(() => reader.waiting > 0);
    reader.open(); // reads begun from now pass; the priming's stay held
    return { reader, follow };
  };

  it('events appended during the wait are not in it, as the log, cut at the call, leaves them out', async () => {
    const { reader, follow } = await primingHeld('app-cut-append');
    const oracle = new Follow({ appSessionId: 'app-cut-oracle' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, reader: new TestReader(head(30)) });
    try {
      await oracle.started;
      const page = follow.snapshot(); // waits for the priming
      reader.inner.append(turns(30, 32));
      await follow.poke(); // the appended turns delivered while the answer waits
      reader.release();
      expect(JSON.stringify(await page)).toBe(JSON.stringify(await oracle.snapshot()));
    } finally {
      reader.release();
      follow.stop();
      oracle.stop();
    }
  });

  // the panel's scalpel-3#5: only a newest window shares the priming's rows; a page before a cursor (one the seam gave while
  // the priming is held) names other rows, and is answered without waiting on it
  // the confirming review's R6: the priming is the newest window at its own cut, epoch and budget; a newest window asked
  // at another cut (turns appended since) or under another budget (`maxBytes`) names other rows, and does not wait on it
  it.each([
    ['after turns appended since the priming began', {}, true],
    ['bounded by maxBytes', { maxBytes: 3_000 }, false],
  ] as const)('a newest window %s does not wait for it: answered with no time passing, as the log answers it', async (_name, request, append) => {
    const { reader, follow } = await primingHeld(`app-cut-newest-${append}`);
    const oracleReader = new TestReader(head(30));
    const oracle = new Follow({ appSessionId: `app-cut-newest-oracle-${append}` as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, reader: oracleReader });
    try {
      await oracle.started;
      if (append) {
        for (const r of [reader, oracleReader]) r.inner.append(turns(30, 34));
        await follow.poke();
        await oracle.poke();
      }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let answered = false;
      const page = follow.snapshot(request).then((answer) => ((answered = true), answer));
      for (let i = 0; i < 100 && !answered; i++) await new Promise((resolve) => setImmediate(resolve));
      expect(answered).toBe(true);
      expect(reader.waiting).toBeGreaterThan(0); // the priming is still held
      expect(JSON.stringify(await page)).toBe(JSON.stringify(await oracle.snapshot(request)));
    } finally {
      vi.useRealTimers();
      reader.release();
      follow.stop();
      oracle.stop();
    }
  });

  it('a page before a cursor does not wait for it: answered with no time passing, as the log answers it', async () => {
    const { reader, follow } = await primingHeld('app-cut-older');
    const oracle = new Follow({ appSessionId: 'app-cut-older-oracle' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, reader: new TestReader(head(30)) });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await oracle.started;
      const cursor = (await oracle.snapshot()).earlier!;
      let answered = false;
      const page = follow.snapshot({ before: cursor }).then((answer) => ((answered = true), answer));
      for (let i = 0; i < 100 && !answered; i++) await new Promise((resolve) => setImmediate(resolve));
      expect(answered).toBe(true);
      expect(reader.waiting).toBeGreaterThan(0); // the priming is still held
      expect(JSON.stringify(await page)).toBe(JSON.stringify(await oracle.snapshot({ before: cursor })));
    } finally {
      vi.useRealTimers();
      reader.release();
      follow.stop();
      oracle.stop();
    }
  });

  // M4 (the review's finding 3; §6's Order as amended 2026-12-14): a reload during the wait keeps the answer's cut, which
  // is answered against the rows the reload left under B-9's rule for the lost: the oracle's log cut at the same count,
  // what the reload lost left out (the review wave 2: a window that lost an occurrence, as well as a shrunk file)
  it.each([
    ['the file shrunk below the window', () => head(16)],
    ['a row inside the window rewritten under its own uuid', () => changedRow(head(30), 'a30', 'reply 30', 'REPLY 30')],
  ])('a reload during the wait keeps its cut, answered against the rows the reload left: %s', async (_name, after) => {
    const { reader, follow } = await primingHeld('app-cut-reload');
    const oracle = oracleFollow({ appSessionId: 'app-cut-reload-oracle' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, quiet: true, window: LONG_WINDOW, reader: new TestReader(head(30)) });
    try {
      await oracle.started;
      const index = follow.transcriptIndex!;
      const cut = index.occurrences;
      const page = follow.snapshot();
      reader.inner.replace(after()); // another inode: the poke reloads
      await follow.poke();
      await until(() => !(follow as unknown as { follower: { reloading: boolean } }).follower.reloading);
      reader.release();
      const answered = await page;
      // the window the answer was placed over lost occurrences in the reload, and none of them is in it
      const first = index.position(answered.events[0]!.id)!;
      expect(Array.from({ length: cut - first }, (_, i) => first + i).some((p) => index.lostAt(p))).toBe(true);
      expect(answered.events.every((event) => !index.lostAt(index.position(event.id)!))).toBe(true);
      // the oracle's log at the same cut, under the rule for the lost
      const log = new FollowLog(LONG_WINDOW, LONG_SESSION);
      log.push(oracle.log.slice(0, cut));
      expect(JSON.stringify(answered)).toBe(JSON.stringify(log.answer({}, cut, true, index)));
      expect(answered.complete).toBe(true);
    } finally {
      reader.release();
      follow.stop();
      oracle.stop();
    }
  });
});

describe('a read the system refuses while answering (IX-18 is for the index, not the file)', () => {
  it('is not ready, reloads nothing and lets the index keep; the next ask is answered', async () => {
    const reader = new TestReader(head(16));
    const follow = new QuietFollow({ appSessionId: 'app-eio' as AppSessionId, sessionId: LONG_SESSION, agent: null, emit: () => true, index: true, window: LONG_WINDOW, reader });
    await follow.started;
    const newest = await follow.snapshot();
    const epoch = (follow as unknown as { follower: { epoch: number } }).follower.epoch;
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      reader.failReads(1);
      const refused = await follow.snapshot({ before: newest.earlier! });
      expect(refused).toMatchObject({ events: [], complete: false, earlier: newest.earlier }); // B-12's not-ready page
      expect(follow.transcriptIndex).not.toBeNull();
      expect((follow as unknown as { follower: { epoch: number } }).follower.epoch).toBe(epoch);
      await follow.poke();
      expect((follow as unknown as { follower: { epoch: number } }).follower.epoch).toBe(epoch); // no reload was queued
      const page = await follow.snapshot({ before: newest.earlier! });
      expect(page.events.length).toBeGreaterThan(0);
      expect(said).not.toHaveBeenCalled(); // nothing let go
    } finally {
      said.mockRestore();
      follow.stop();
    }
  });
});

// the panel's scalpel-3#2: an answer refused because the file refused its read (IX-26) changes nothing the follow reports,
// so its reader would hear nothing to ask again at; the follow tries the answer again itself, backing off, and once the
// file gives it, says its state again: the reader's sign to ask
describe('a read the system refused, then gives: the follow says so', () => {
  it('a follow that sends events reports its state again once the refused answer can be given', async () => {
    const reader = new TestReader(head(16));
    const states: string[] = [];
    const follow = new Follow({ appSessionId: 'app-eio' as AppSessionId, sessionId: LONG_SESSION, agent: null, index: true, window: LONG_WINDOW, reader, emit: (name, payload) => (name === 'fs.followState' && states.push((payload as { state: string }).state), true) });
    try {
      await follow.started;
      const newest = await follow.snapshot();
      expect(states.at(-1)).toBe('following');
      const told = states.length;
      reader.failReads(2); // the answer's read, and the follow's first try again
      expect(await follow.snapshot({ before: newest.earlier! })).toMatchObject({ events: [], complete: false });
      await vi.waitFor(() => expect(states.length).toBe(told + 1), { timeout: 4_000, interval: 20 });
      expect(states.at(-1)).toBe('following'); // the sign
      expect((await follow.snapshot({ before: newest.earlier! })).events.length).toBeGreaterThan(0);
    } finally {
      follow.stop();
    }
  });
});

describe('the page cache (§5)', () => {
  it('keeps what fits its cap by charge, least recently used out first, and lets a follow\'s entries go', () => {
    const cache = new PageCache(100);
    const a = cache.newFollow();
    const b = cache.newFollow();
    const event = (n: number) => ({ id: `e${n}` }) as never;
    cache.put(a, 0, event(0), 40);
    cache.put(a, 1, event(1), 40);
    expect(cache.get(a, 0)).toEqual({ id: 'e0' }); // now the most recent
    cache.put(b, 0, event(2), 40); // past the cap: a's position 1, the least recent, goes
    expect(cache.get(a, 1)).toBeUndefined();
    expect(cache.bytes).toBe(80);
    cache.put(b, 1, event(3), 101); // more than the cap alone: not kept
    expect(cache.get(b, 1)).toBeUndefined();
    cache.dropFollow(a);
    expect(cache.heldBy(a)).toBe(0);
    expect(cache.heldBy(b)).toBe(1);
    expect(cache.bytes).toBe(40);
    expect(new PageCache(0).newFollow()).toBe(1);
  });

  it('keeps its use order through churn far past its cap: the newest entries stay, in the order last used', () => {
    const cache = new PageCache(10 * 8);
    const a = cache.newFollow();
    for (let p = 0; p < 50_000; p++) cache.put(a, p, { id: `e${p}` } as never, 8);
    expect(cache.size).toBe(10);
    expect(cache.bytes).toBe(80);
    expect(cache.order().map((key) => key - a * 0x1_0000_0000)).toEqual(Array.from({ length: 10 }, (_, i) => 49_990 + i));
    cache.get(a, 49_992);
    cache.put(a, 50_000, { id: 'e50000' } as never, 8); // the least recent, 49_990, goes
    expect(cache.order().map((key) => key - a * 0x1_0000_0000)).toEqual([49_991, 49_993, 49_994, 49_995, 49_996, 49_997, 49_998, 49_999, 49_992, 50_000]);
    cache.put(a, 49_995, { id: 'again' } as never, 16); // put again, heavier: replaced and the most recent; the oldest goes for room
    expect(cache.get(a, 49_995)).toEqual({ id: 'again' });
    expect(cache.bytes).toBeLessThanOrEqual(80);
    cache.dropFollow(a);
    expect([cache.size, cache.bytes, cache.order()]).toEqual([0, 0, []]);
  });

  it('holds nothing at a cap of zero', () => {
    const cache = new PageCache(0);
    const a = cache.newFollow();
    cache.put(a, 0, { id: 'e' } as never, 2);
    expect(cache.size).toBe(0);
  });
});
