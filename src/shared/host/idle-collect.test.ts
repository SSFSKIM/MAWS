// The idle collection (P5 Decision Log 124's lever): what must never happen or be lost, and the last-resort collection's gc
// staying private to its module. A dropped holding collects while the process stays idle and stays owed through a busy
// reading. The quiet entry (Decision Log 273) waits out activity, never lands on work, passes nothing grown only by the
// guard, and arms its clock only by activity. That the hosts collect at an idle and a quiet entry: mawsd/daemon.test.ts.
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { ACTIVITY_QUIET_MS, eventNews, GROWTH_BYTES, idleCollector, IO_RETRIES, IO_RETRY_MS, lastResortCollect, type HeapSize } from './idle-collect';

const MIB = GROWTH_BYTES;

function rig(heap: HeapSize = { used: 20 * MIB, physical: 40 * MIB }) {
  const queued: (() => void)[] = [];
  const live = { quiet: true }; // the process's live state, which its caller may not have told yet
  const collect = vi.fn(() => void Object.assign(heap, { used: 5 * MIB, physical: 10 * MIB }));
  const collector = idleCollector({ log: () => {}, collect, heap: () => ({ ...heap }), defer: (run) => queued.push(run), now: () => 0, quiet: () => live.quiet });
  const turn = () => queued.splice(0).forEach((run) => run());
  return { collector, collect, turn, live };
}

describe('the idle collector', () => {
  it('keeps a dropped holding owed through a collection that finds the process busy', () => {
    const { collector, collect, turn, live } = rig();
    collector.set(true);
    turn();
    collector.dropped();
    live.quiet = false;
    turn();
    expect(collect).toHaveBeenCalledOnce();
    live.quiet = true;
    collector.set(true);
    turn(); // the heap reads as the last collection left it: only the owed holding collects
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('collects while it stays idle when a holding is dropped, whatever the heap reads, and only while idle', () => {
    const { collector, collect, turn } = rig();
    collector.set(true);
    turn();
    collector.dropped(); // a released session's transcript: garbage that neither size shows
    turn();
    expect(collect).toHaveBeenCalledTimes(2);
    collector.set(false);
    collector.dropped();
    turn();
    expect(collect).toHaveBeenCalledTimes(2);
  });
});

// A process whose idle predicate stays false (clients connected), with a clock of its own and the timers it armed.
function quietRig() {
  const heap: HeapSize = { used: 20 * MIB, physical: 40 * MIB };
  const queued: (() => void)[] = [];
  const live: { settled: boolean; quiet: boolean; io: boolean } = { settled: true, quiet: false, io: false };
  let clock = 0;
  const timers: { at: number; run: () => void; cleared: boolean }[] = [];
  const collect = vi.fn(() => void Object.assign(heap, { used: 5 * MIB, physical: 10 * MIB }));
  const collector = idleCollector({
    log: () => {}, collect, heap: () => ({ ...heap }), defer: (run) => queued.push(run), now: () => clock, quiet: () => live.quiet,
    activity: { settled: () => live.settled },
    io: () => live.io,
    timer: (run, ms) => {
      const timer = { at: clock + ms, run, cleared: false };
      timers.push(timer);
      return () => void (timer.cleared = true);
    },
  });
  const armed = () => timers.filter((t) => !t.cleared && t.at >= 0).length;
  // time passes: every timer due by then fires in order, and each turn after it runs
  const advance = (ms: number) => {
    const until = clock + ms;
    for (;;) {
      const due = timers.filter((t) => !t.cleared && t.at >= 0 && t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      clock = due.at;
      due.at = -1; // fired
      due.run();
      queued.splice(0).forEach((run) => run());
    }
    clock = until;
  };
  return { heap, collector, collect, live, advance, armed };
}

describe('the quiet entry (Decision Log 273)', () => {
  it('waits out activity: each one starts the quiet period again', () => {
    const { collector, collect, advance } = quietRig();
    collector.activity();
    advance(20_000);
    collector.activity();
    advance(20_000); // the first activity's period has run out, the second's has not
    expect(collect).not.toHaveBeenCalled();
    advance(ACTIVITY_QUIET_MS - 20_000);
    expect(collect).toHaveBeenCalledOnce();
  });

  it('never collects on work: a period that runs out while something is in flight collects nothing, and the work’s end arms the next', () => {
    const { collector, collect, live, advance, armed } = quietRig();
    collector.activity();
    live.settled = false; // a command still unanswered
    advance(ACTIVITY_QUIET_MS);
    expect(collect).not.toHaveBeenCalled();
    expect(armed()).toBe(0);
    live.settled = true;
    collector.activity(); // its answer
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledOnce();
  });

  it('never collects on work told between the period’s end and the collection’s turn', () => {
    const heap: HeapSize = { used: 20 * MIB, physical: 40 * MIB };
    const queued: (() => void)[] = [];
    let fire: (() => void) | null = null;
    let clock = 0;
    const collect = vi.fn();
    const collector = idleCollector({ log: () => {}, collect, heap: () => ({ ...heap }), defer: (run) => queued.push(run), now: () => clock, quiet: () => false, activity: { settled: () => true }, timer: (run) => ((fire = run), () => {}) });
    collector.activity();
    clock = ACTIVITY_QUIET_MS;
    fire!();
    collector.activity(); // a request arrived before the loop turned
    queued.splice(0).forEach((run) => run());
    expect(collect).not.toHaveBeenCalled();
  });

  it('re-arms only at activity, and the guard skips a period that finds nothing grown: a client idling repeatedly costs nothing after the first', () => {
    const { heap, collector, collect, advance } = quietRig();
    collector.activity();
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledOnce();
    collector.activity(); // the client's next request
    heap.used += MIB - 1;
    heap.physical += MIB - 1;
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledOnce();
    collector.activity(); // and one whose work grew the heap
    heap.used += 1;
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('counts each open lifetime: one still open holds it off', () => {
    const { collector, collect, advance } = quietRig();
    const first = collector.work();
    const second = collector.work();
    first();
    advance(2 * ACTIVITY_QUIET_MS);
    expect(collect).not.toHaveBeenCalled();
    second();
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledOnce();
  });

  it('gives a period up when its I/O never settles, so a stuck write is no clock', () => {
    const { collector, collect, live, advance, armed } = quietRig();
    collector.activity();
    live.io = true;
    advance(ACTIVITY_QUIET_MS + IO_RETRIES * IO_RETRY_MS);
    expect(armed()).toBe(0);
    live.io = false;
    advance(10 * ACTIVITY_QUIET_MS);
    expect(collect).not.toHaveBeenCalled();
    collector.activity(); // the next period asks again
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledOnce();
  });

  // The review's scene: a kept session whose engine lives, its memory sampled every 10 s, each sample re-sending its status
  // with only `memory` moved, and the budget with only its total and sample time; told through eventNews as the hosts do
  it('collects once after a quiet period that only periodic samples crossed, then not again until real activity', () => {
    const { heap, collector, collect, advance, armed } = quietRig();
    const news = eventNews();
    const status = (over: Record<string, unknown> = {}, rssKiB = 1_000) => ({ appSessionId: 'app-1', status: { process: 'ready', turn: null, lastUsedAt: 't0', memory: { rssKiB, treeRssKiB: rssKiB, sampledAt: `s${rssKiB}` }, ...over } });
    const tell = (name: string, payload: unknown) => void (news.news(name, payload) && collector.activity());
    tell('session.status', status()); // the session's first status: news
    tell('engine.budget', { enabled: true, totalKiB: 1_000, sampledAt: 's0', over: false });
    for (let sample = 1; sample <= 12; sample += 1) {
      advance(10_000);
      heap.used += MIB; // what the samples allocate
      tell('session.status', status({}, 1_000 + sample));
      tell('engine.budget', { enabled: true, totalKiB: 1_000 + sample, sampledAt: `s${sample}`, over: false });
    }
    expect(collect).toHaveBeenCalledOnce(); // at 30 s, the samples crossing it no activity
    expect(armed()).toBe(0); // and no clock left: the next samples wake nothing
    tell('session.status', status({ turn: { id: 'app:L1:1:0' } }, 2_000)); // a turn: a change of state
    advance(ACTIVITY_QUIET_MS);
    expect(collect).toHaveBeenCalledTimes(2);
  });
});

describe('the last-resort collection', () => {
  it('runs V8’s collection with a gc no other context can reach', () => {
    const global = typeof (globalThis as { gc?: unknown }).gc; // 'function' only in a process started with --expose-gc
    lastResortCollect();
    lastResortCollect();
    expect(typeof (globalThis as { gc?: unknown }).gc).toBe(global);
    if (global === 'undefined') expect(runInNewContext('typeof gc')).toBe('undefined');
  });
});
