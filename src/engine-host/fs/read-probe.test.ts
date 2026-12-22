// perf-under-load M12's Mac diagnostic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12): with the load
// probe on, the fs service says which read served a session's history and how long it took (`historySeam`,
// `eventsSnapshot`), when it let a follow go, and how long a follow took to read its transcript through. Each is a
// counter and a line entry with its session's tag and start time, so the diagnostic can place it inside one tab switch.
// Off, nothing is kept.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { holdProbe, probing, readProbe } from '@shared/perf/counters';
import { longTranscript as transcript, LONG_SESSION as SESSION, LONG_DIR as DIR } from '../../../test/support/long-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { StoreFixture } from '../../../test/support/store-fixture';
import { FsService, type FsServiceOptions, type InterestSource } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const APP = 'app-long' as AppSessionId;

describe("the fs service's reads, releases and read-throughs on the load probe", () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let release: (() => void) | null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    release = null;
  });
  afterEach(async () => {
    service?.stop();
    release?.();
    await fixture.dispose();
    expect(probing()).toBe(false);
  });

  const start = async (options: Partial<FsServiceOptions> = {}) => {
    service = new FsService({ paths: fixture.paths, emit: () => true, reconcileMs: 20, releaseMs: 150, log: () => {}, ...options });
    await service.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    return service;
  };
  const shownSource = () => {
    let shown = new Set([APP]);
    let set = new Set([APP]);
    const listeners = new Set<() => void>();
    const value: InterestSource = { set: () => set, shown: () => shown, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) };
    const tell = () => listeners.forEach((listener) => listener());
    return { value, hide: () => ((shown = new Set()), tell()), leave: () => ((shown = new Set()), (set = new Set()), tell()) };
  };

  it('records each read by name with its session, start and milliseconds; a release; and a follow read through', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(6));
    const fs = await start();
    release = holdProbe();
    const interest = shownSource();
    fs.watchInterest(interest.value);
    const before = Date.now();
    await fs.historySeam(APP, async () => [] as MessageUuid[], 'first'); // a live session's switch: its first page's seam
    const first = await fs.eventsSnapshot(APP, null, {}, true); // a first page through the quiet follow
    await fs.eventsSnapshot(APP, null, { before: first.events.at(-1)!.id }, true); // and a page before a cursor (a scroll up)
    interest.hide();
    // M2: released while its session stays in interest, the history follow goes dormant, keeping its index
    await expect.poll(() => fs.indexEntries().map((entry) => entry.state), { timeout: 2_000, interval: 20 }).toEqual(['dormant']);
    const reading = readProbe()!;

    expect(reading.counters['fs.historySeam']?.n).toBe(1);
    expect(reading.counters['fs.eventsSnapshot']?.n).toBe(2);
    expect(reading.counters['fs.historySeam.ms']?.n).toBeGreaterThanOrEqual(0);
    expect(reading.counters['fs.release.quiet']?.n).toBe(1);
    expect(reading.counters['fs.release.follow']).toBeUndefined();

    const reads = reading.fields.reads as { read: string; page: string; session: string; at: number; ms: number; outcome?: string; bytesRead?: number; from?: string; waited?: boolean }[];
    // each read names the page it served: a first page (a switch's) or an older one (a scroll's)
    expect(reads.map((r) => [r.read, r.page, r.session])).toEqual([['historySeam', 'first', APP], ['eventsSnapshot', 'first', APP], ['eventsSnapshot', 'older', APP]]);
    for (const r of reads) {
      expect(r.at).toBeGreaterThanOrEqual(before);
      expect(r.ms).toBeGreaterThanOrEqual(0);
    }
    expect(reads[0]!.outcome).toBe('cursor'); // read through within the wait: the whole transcript is before an empty journal's seam
    expect(reads[1]!.outcome).toBe('complete');
    // the transcript index (§10): what each read read of the file, whence, and whether it waited for a wake; the seam is
    // placed from the index alone and reads nothing
    expect(reads.map((r) => [r.from, r.waited])).toEqual([['index', false], ['cache', false], ['cache', false]]); // the follow's delivery filled the cache
    expect(reads.map((r) => r.bytesRead)).toEqual([0, 0, 0]);
    expect(reading.fields.releases).toEqual([{ session: APP, quiet: true, at: expect.any(Number), cause: 'unshown', kept: expect.objectContaining({ dormant: true }) }]);
    await fs.historySeam(APP, async () => [] as MessageUuid[], 'older');
    const after = readProbe()!;
    expect((after.fields.reads as { page: string; from: string; waited: boolean }[]).map((r) => [r.page, r.from, r.waited])).toEqual([['older', 'index', true]]); // a still-reading cursor's page, which waited for the wake
    // the seam over an empty journal needs the suffix, so it woke the dormant follow and waited: an unchanged file, a hit
    expect(after.fields.wakes).toEqual([{ session: APP, role: 'history', at: expect.any(Number), ms: expect.any(Number), kind: 'hit', cause: null, bytesRead: 0 }]);
    expect(after.counters['fs.index.wake.hit']?.n).toBe(1);
    expect(reading.fields.backfills).toEqual([{ session: APP, quiet: true, at: expect.any(Number), ms: expect.any(Number), bytesRead: expect.any(Number) }]);
  });

  it("names a page `cache` only when the cache answered it: one whose rows were read is `index`, and so is one that needed no row", async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(6));
    const fs = await start({ pageCacheBytes: 0 });
    release = holdProbe();
    const first = await fs.eventsSnapshot(APP, null, {}, true);
    const oldest = first.events[0]!.id;
    await fs.eventsSnapshot(APP, null, { before: oldest }, true); // before the first event: an empty page, nothing materialised
    const reads = readProbe()!.fields.reads as { from: string; bytesRead: number }[];
    expect(reads.map((r) => r.from)).toEqual(['index', 'index']);
    expect(reads[0]!.bytesRead).toBeGreaterThan(0);
    expect(reads[1]!.bytesRead).toBe(0);
  });

  // The transcript index (its spec, §10): each live index's report by the memory model's five terms, and the report of
  // the index a release kept, taken once it is dormant, or let go, taken before the stop (`kept`; `dormant` says whether
  // the index stayed)
  it("lists each live index by its follow's role and state, and a release carries the report of the index it kept", async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(6));
    const fs = await start();
    release = holdProbe();
    const interest = shownSource();
    fs.watchInterest(interest.value);
    expect(fs.indexEntries()).toEqual([]);
    await fs.eventsSnapshot(APP, null, {}, true); // the history follow, read through
    const live = fs.indexEntries();
    expect(live).toEqual([{ session: APP, role: 'history', state: 'following', rows: expect.any(Number), occurrences: expect.any(Number), lost: 0, bytes: { rows: expect.any(Number), occurrences: expect.any(Number), literal: expect.any(Number), dictionaries: expect.any(Number), resolver: expect.any(Number) } }]);
    expect(live[0]!.rows).toBeGreaterThan(0);
    expect(live[0]!.occurrences).toBeGreaterThan(0);
    for (const term of Object.values(live[0]!.bytes)) expect(term).toBeGreaterThan(0);

    interest.hide();
    await expect.poll(() => fs.indexEntries().map((entry) => entry.state), { timeout: 2_000, interval: 20 }).toEqual(['dormant']);
    const { rows, occurrences, lost, bytes } = live[0]!;
    // dormant, its index compacted (the columns give back their growth's slack); the release reports what it keeps, the
    // report taken after the compaction (the panel's scalpel-4#7), which IX-22's tripwire reads
    const kept = fs.indexEntries()[0]!;
    expect(kept).toMatchObject({ session: APP, role: 'history', state: 'dormant', rows, occurrences, lost });
    expect(kept.bytes.occurrences + kept.bytes.rows).toBeLessThan(bytes.occurrences + bytes.rows);
    expect(readProbe()!.fields.releases).toEqual([{ session: APP, quiet: true, at: expect.any(Number), cause: 'unshown', kept: { rows, occurrences, lost, bytes: kept.bytes, dormant: true } }]);
    // its session closed: the dormant follow is stopped, a release of another cause, which a switch's reading never takes
    interest.leave();
    await expect.poll(() => fs.indexEntries(), { timeout: 2_000, interval: 20 }).toEqual([]);
    expect(readProbe()!.fields.releases).toEqual([{ session: APP, quiet: true, at: expect.any(Number), cause: 'left-interest', kept: expect.objectContaining({ dormant: false }) }]);
  });

  it('a follow that builds no index lists none, and its release keeps none', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(4));
    service = new FsService({ paths: fixture.paths, emit: () => true, reconcileMs: 20, releaseMs: 150, log: () => {}, oracle: oracleFollow });
    await service.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    const fs = service;
    release = holdProbe();
    const interest = shownSource();
    fs.watchInterest(interest.value);
    await fs.eventsSnapshot(APP, null, {}, true);
    expect(fs.state().followed).toHaveLength(1);
    expect(fs.indexEntries()).toEqual([]);
    interest.hide();
    await expect.poll(() => fs.state().followed, { timeout: 2_000, interval: 20 }).toEqual([]);
    expect(readProbe()!.fields.releases).toEqual([{ session: APP, quiet: true, at: expect.any(Number), cause: 'unshown', kept: null }]);
  });

  it('keeps nothing while the probe is off', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(2));
    const fs = await start();
    await fs.eventsSnapshot(APP, null, {}, true);
    release = holdProbe();
    expect(readProbe()).toEqual({ counters: {}, gauges: expect.any(Object), hist: {}, fields: expect.any(Object) });
    expect(readProbe()!.fields.reads).toBeUndefined();
  });
});
