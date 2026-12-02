// The delivery lane (P5 O9 M2, Interfaces §B "The delivery lane"): one ordered lane per session, one `deliver` in flight,
// each send's seq written before its post, retried under its own key, and each send's fate tracked by its key.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DeliveryLane, fileSeqStore, type PostResult } from './deliveries';

const scratch: string[] = [];
afterEach(() => {
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
});
const userData = () => {
  const d = mkdtempSync(join(tmpdir(), 'o9l-'));
  scratch.push(d);
  return d;
};

const timing = { retryDelaysMs: [20, 40], answerMs: 300, keepMs: 200, capacity: 8 };
const submitted: PostResult = { kind: 'answer', status: 200, body: { ok: true, result: { submitted: true } } };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

function laneWith(post: (body: Record<string, unknown>, launch: string | null) => Promise<PostResult>, data = userData(), launch: { now: string | null } = { now: 'launch-1' }) {
  const seqs = fileSeqStore(join(data, 'lane-a', 'deliveries.json'));
  let changes = 0;
  const lane = new DeliveryLane({ writer: 'maws/ref', session: 'sess-1', seqs, launch: () => launch.now, post, changed: () => void (changes += 1), timing });
  return { lane, data, changes: () => changes };
}

describe('the delivery lane', () => {
  it('posts sends in arrival order, the second only once the first has its answer', async () => {
    const first = deferred<PostResult>();
    const posted: number[] = [];
    const { lane } = laneWith(async (body) => {
      const seq = (body.key as { seq: number }).seq;
      posted.push(seq);
      return seq === 1 ? first.promise : submitted;
    });
    const a = lane.send('one');
    const b = lane.send('two');
    await new Promise((r) => setTimeout(r, 30));
    expect(posted).toEqual([1]);
    expect(lane.entries().map((d) => [d.key.seq, d.state])).toEqual([[1, 'queued'], [2, 'queued']]);
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1'); // the stream may name the fate before the post answers
    expect(await a).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'entered', uuid: 'row-1' });
    expect(posted).toEqual([1]); // the next still waits for the first post's answer
    first.resolve(submitted);
    await expect.poll(() => posted).toEqual([1, 2]);
    lane.fate({ writer: 'maws/ref', seq: 2 }, 'entered', 'row-2');
    expect(await b).toEqual({ key: { writer: 'maws/ref', seq: 2 }, state: 'entered', uuid: 'row-2' });
  });

  it('writes the seq before its post, so the file names it when the post goes', async () => {
    const data = userData();
    const file = join(data, 'lane-a', 'deliveries.json');
    const seen: unknown[] = [];
    const { lane } = laneWith(async () => {
      seen.push(JSON.parse(readFileSync(file, 'utf8')));
      return submitted;
    }, data);
    void lane.send('one');
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ version: 1, seq: { 'sess-1': 1 } });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const again = fileSeqStore(file); // a restart goes on from the file
    expect(again.allocate('sess-1')).toBe(2);
  });

  it('retries a timed-out post under the same key, and reads duplicate to a retry as taken', async () => {
    const bodies: Record<string, unknown>[] = [];
    const { lane } = laneWith(async (body) => {
      bodies.push(body);
      if (bodies.length === 1) return { kind: 'answer', status: 504, body: { error: 'the session did not answer' } };
      return { kind: 'answer', status: 200, body: { ok: true, result: { duplicate: true } } };
    });
    const answer = lane.send('one');
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies.map((b) => b.key)).toEqual([{ writer: 'maws/ref', seq: 1 }, { writer: 'maws/ref', seq: 1 }]);
    expect(bodies[0]).toEqual({ op: 'deliver', key: { writer: 'maws/ref', seq: 1 }, text: 'one' });
    await expect.poll(() => lane.entries()[0]?.state).toBe('submitted');
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1');
    expect(await answer).toMatchObject({ state: 'entered', uuid: 'row-1' });
  });

  it('ends a send unconfirmed after three lost posts, and the next send goes under the next seq', async () => {
    const seqs: number[] = [];
    const { lane } = laneWith(async (body) => {
      const seq = (body.key as { seq: number }).seq;
      seqs.push(seq);
      return seq === 1 ? { kind: 'lost' } : submitted;
    });
    expect(await lane.send('one')).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'unconfirmed', reason: 'the bridge did not answer its post' });
    const next = lane.send('two');
    await expect.poll(() => seqs).toEqual([1, 1, 1, 2]);
    lane.fate({ writer: 'maws/ref', seq: 2 }, 'entered', 'row-2');
    expect(await next).toMatchObject({ key: { seq: 2 }, state: 'entered' });
  });

  it('reads duplicate to a first copy as refused, never a success', async () => {
    const { lane } = laneWith(async () => ({ kind: 'answer', status: 200, body: { ok: true, result: { duplicate: true } } }));
    expect(await lane.send('one')).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'refused', reason: 'the bridge had already taken this key' });
  });

  it('ends a send refused with the bridge’s reason, whether its post or its entry is refused', async () => {
    const { lane } = laneWith(async (body) =>
      (body.key as { seq: number }).seq === 1
        ? { kind: 'answer', status: 200, body: { ok: false, error: 'MAWS controls this session', code: 'lane-b' } }
        : submitted);
    expect(await lane.send('one')).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'refused', reason: 'MAWS controls this session', code: 'lane-b' });
    const idle = lane.send('two');
    await expect.poll(() => lane.entries().find((d) => d.key.seq === 2)?.state).toBe('submitted');
    lane.fate({ writer: 'maws/ref', seq: 2 }, 'refused', undefined, 'the prompt was dropped: queue full');
    expect(await idle).toEqual({ key: { writer: 'maws/ref', seq: 2 }, state: 'refused', reason: 'the prompt was dropped: queue full' });
  });

  // sminos 1.70.2's `delivered held`: why a submitted send waits, a panel open in the terminal, until the bridge says it
  // no longer does, the send settles, or the stream that would say so is lost; no fate
  it('carries a submitted send’s hold until the bridge clears it, and drops it once the send settles', async () => {
    const { lane, changes } = laneWith(async () => submitted);
    const key = { writer: 'maws/ref', seq: 1 };
    await lane.send('one');
    const before = changes();
    lane.hold(key, 'panel');
    expect(lane.entries()).toEqual([expect.objectContaining({ state: 'submitted', hold: 'panel' })]);
    expect(changes()).toBe(before + 1);
    lane.hold(key, 'panel'); // said again: nothing changes
    expect(changes()).toBe(before + 1);
    lane.hold(key, null);
    expect(lane.entries()[0]).not.toHaveProperty('hold');
    lane.hold(key, 'panel');
    lane.fate(key, 'waiting-for-something-new'); // an outcome no bridge has yet
    expect(lane.entries()[0]).toMatchObject({ state: 'submitted', hold: 'panel' });
    lane.fate(key, 'entered', 'row-1');
    expect(lane.entries()).toEqual([{ key, at: expect.any(String), state: 'entered', uuid: 'row-1' }]);
    lane.hold(key, 'panel'); // late, for a settled send
    expect(lane.entries()[0]).not.toHaveProperty('hold');
  });

  it('drops a hold when the stream that would clear it is lost, the send still submitted until the fresh snapshot', async () => {
    const { lane, changes } = laneWith(async () => submitted);
    const key = { writer: 'maws/ref', seq: 1 };
    await lane.send('one');
    lane.hold(key, 'panel');
    const before = changes();
    lane.streamLost();
    expect(lane.entries()).toEqual([{ key, at: expect.any(String), state: 'submitted' }]);
    expect(changes()).toBe(before + 1);
  });

  it('answers a send still submitted at its bound, its later fate arriving in the entries', async () => {
    const { lane } = laneWith(async () => submitted);
    expect(await lane.send('one')).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'submitted' });
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1');
    expect(lane.entries()).toMatchObject([{ key: { seq: 1 }, state: 'entered', uuid: 'row-1' }]);
  });

  it('makes a send still submitted when its stream is lost unconfirmed once the fresh snapshot arrives', async () => {
    const { lane } = laneWith(async () => submitted);
    const answer = lane.send('one');
    await expect.poll(() => lane.entries()[0]?.state).toBe('submitted');
    lane.streamLost();
    expect(lane.entries()[0]?.state).toBe('submitted');
    lane.snapshotArrived();
    expect(await answer).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'unconfirmed', reason: 'the bridge’s stream was lost before it said whether this entered' });
  });

  it('holds at most eight sends, and keeps settled ones only a while', async () => {
    const gate = deferred<PostResult>();
    const { lane } = laneWith(() => gate.promise);
    const sends = Array.from({ length: 8 }, (_, i) => lane.send(`m${i}`));
    expect(await lane.send('ninth')).toEqual({ key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' });
    gate.resolve({ kind: 'answer', status: 200, body: { ok: false, error: 'no' } });
    await Promise.all(sends);
    expect(lane.entries()).toHaveLength(8);
    await expect.poll(() => lane.entries().length, { timeout: 2000 }).toBe(0);
  });

  it('refuses what is queued when the lane closes', async () => {
    const gate = deferred<PostResult>();
    const { lane } = laneWith(() => gate.promise);
    void lane.send('one');
    const queued = lane.send('two');
    lane.close('the session’s bridge went away');
    expect(await queued).toMatchObject({ key: { seq: 2 }, state: 'refused', reason: 'the session’s bridge went away' });
    gate.resolve(submitted);
  });

  it('posts nothing more once the lane closes while a post is out, the send settled unconfirmed', async () => {
    const gate = deferred<PostResult>();
    let posts = 0;
    const { lane } = laneWith(() => {
      posts += 1;
      return posts === 1 ? gate.promise : Promise.resolve(submitted);
    });
    const answer = lane.send('one');
    await expect.poll(() => posts).toBe(1);
    lane.close('the session left the terminal');
    gate.resolve({ kind: 'lost', why: 'gone' }); // the post out when it closed is lost: a temporary loss would retry it
    await new Promise((r) => setTimeout(r, 120)); // past both retry delays
    expect(posts).toBe(1);
    expect(await answer).toMatchObject({ key: { seq: 1 }, state: 'unconfirmed' });
    expect(lane.entries()).toMatchObject([{ key: { seq: 1 }, state: 'unconfirmed' }]);
  });

  it('keeps retrying the send being posted across a bridge loss, refusing only what waits behind it', async () => {
    let posts = 0;
    const { lane } = laneWith(async () => {
      posts += 1;
      return posts === 1 ? { kind: 'lost', why: 'gone' } : submitted;
    });
    const first = lane.send('one');
    const second = lane.send('two');
    await expect.poll(() => posts).toBe(1);
    lane.dropQueued('the session’s bridge went away');
    expect(await second).toMatchObject({ key: { seq: 2 }, state: 'refused' });
    await expect.poll(() => posts).toBe(2); // its retry, under the same key
    await expect.poll(() => lane.entries()[0]?.state).toBe('submitted');
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1');
    expect(await first).toMatchObject({ state: 'entered' });
  });

  it('starts above the clock when its file does not parse, so no key falls below a mark already taken', () => {
    const data = userData();
    const file = join(data, 'deliveries.json');
    writeFileSync(file, '{not json');
    const before = Date.now();
    expect(fileSeqStore(file, () => {}).allocate('sess-1')).toBeGreaterThanOrEqual(before);
  });

  // Fix wave 1 (the task review's findings 1, 3 and 4)
  it('posts every retry of a send under the launch it was admitted under, whatever the session’s launch is now', async () => {
    const launch = { now: 'launch-1' as string | null };
    const launches: (string | null)[] = [];
    const { lane } = laneWith(async (_body, at) => {
      launches.push(at);
      launch.now = launches.length === 1 ? 'launch-2' : null; // rediscovery moves the launch on, then clears it
      return launches.length < 3 ? { kind: 'lost' } : submitted;
    }, userData(), launch);
    void lane.send('one');
    await expect.poll(() => launches.length).toBe(3);
    expect(launches).toEqual(['launch-1', 'launch-1', 'launch-1']);
  });

  it('settles an unconfirmed send with the fate the stream names later, and never posts it again', async () => {
    let posts = 0;
    const { lane } = laneWith(async () => {
      posts += 1;
      return { kind: 'lost' };
    });
    expect(await lane.send('one')).toMatchObject({ state: 'unconfirmed' });
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1');
    expect(lane.entries()).toEqual([{ key: { writer: 'maws/ref', seq: 1 }, at: expect.any(String) as unknown, state: 'entered', uuid: 'row-1' }]);
    const { lane: other } = laneWith(async () => ({ kind: 'lost' }));
    await other.send('two');
    other.fate({ writer: 'maws/ref', seq: 1 }, 'refused', undefined, 'the prompt was dropped');
    expect(other.entries()[0]).toMatchObject({ state: 'refused', reason: 'the prompt was dropped' });
    await new Promise((r) => setTimeout(r, 100));
    expect(posts).toBe(3);
  });

  it('makes a send whose post was out when the stream was lost unconfirmed, once the snapshot and the late answer are both in', async () => {
    const gate = deferred<PostResult>();
    const { lane } = laneWith(() => gate.promise);
    const answer = lane.send('one');
    await expect.poll(() => lane.entries()[0]?.state).toBe('queued');
    lane.streamLost(); // the post is still out
    lane.snapshotArrived();
    gate.resolve(submitted); // the late acknowledgement, no fate with it
    expect(await answer).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'unconfirmed', reason: 'the bridge’s stream was lost before it said whether this entered' });
  });

  it('marks a send posted while the stream is down, so it ends unconfirmed at the snapshot, freeing its place', async () => {
    const { lane } = laneWith(async () => submitted);
    lane.streamLost();
    const answers = Array.from({ length: 8 }, (_, i) => lane.send(`m${i}`));
    await expect.poll(() => lane.entries().filter((d) => d.state === 'submitted').length).toBe(8);
    expect(await lane.send('ninth')).toMatchObject({ key: null, code: 'busy' });
    lane.snapshotArrived();
    expect((await Promise.all(answers)).map((a) => a.state)).toEqual(Array(8).fill('unconfirmed'));
    expect(await lane.send('tenth')).toMatchObject({ key: { seq: 9 } }); // the stuck ones no longer hold the capacity
  });
});

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §5 "Lane A across the move"): the old
// session's lane hands its unsettled sends to the successor's as places, which keep their order and are sent again only
// where MAWS knows they did not enter.
describe('the lane across the move', () => {
  const WORDS = 'the session moved to the background (← in the terminal)';
  const moved: PostResult = { kind: 'answer', status: 200, body: { ok: false, error: WORDS, code: 'moved' } };
  const key = (seq: number) => ({ writer: 'maws/ref', seq });
  const seqOf = (body: Record<string, unknown>) => (body.key as { seq: number }).seq;

  // Two lanes over one counter, as the driver makes them: the old session's, and at `repoint` the successor's, gated.
  function lanes(oldPost: (body: Record<string, unknown>) => Promise<PostResult>, over: Partial<typeof timing> = {}, windowMs = 300) {
    const data = userData();
    const seqs = fileSeqStore(join(data, 'lane-a', 'deliveries.json'));
    const t = { ...timing, answerMs: 2000, ...over };
    const old = new DeliveryLane({ writer: 'maws/ref', session: 'x', seqs, launch: () => 'launch-x', post: (body) => oldPost(body), changed: () => {}, timing: t, moveWindowMs: windowMs });
    const posted: { seq: number; text: unknown; launch: string | null }[] = [];
    let next: DeliveryLane | null = null;
    const repoint = (answer: (body: Record<string, unknown>) => PostResult = () => submitted) => {
      next = new DeliveryLane({
        writer: 'maws/ref', session: 'y', seqs, launch: () => 'launch-y', changed: () => {}, timing: t, moveWindowMs: windowMs, gated: true,
        post: async (body, launch) => {
          posted.push({ seq: seqOf(body), text: body.text, launch });
          return answer(body);
        },
      });
      next.adopt(old);
      return next;
    };
    return { old, seqs, posted, repoint, file: join(data, 'lane-a', 'deliveries.json') };
  }

  it('seeds a session’s counter past a number, written before it returns, and never lowers one', () => {
    const { seqs, file } = lanes(async () => submitted);
    for (let i = 0; i < 3; i += 1) seqs.allocate('x');
    expect(seqs.last('x')).toBe(3);
    expect(seqs.last('y')).toBe(0);
    seqs.seed('y', 3);
    expect((JSON.parse(readFileSync(file, 'utf8')) as { seq: Record<string, number> }).seq.y).toBe(3);
    seqs.seed('y', 1);
    expect(seqs.last('y')).toBe(3);
    expect(seqs.allocate('y')).toBe(4);
  });

  it('holds a send its first post found moved, posts nothing more, and refuses it moved only when no re-point comes in the window', async () => {
    const posts: number[] = [];
    const { old } = lanes(async (body) => {
      posts.push(seqOf(body));
      return moved;
    }, { answerMs: 100 }, 400);
    const a = old.send('one');
    const b = old.send('two');
    expect(await a).toEqual({ key: key(1), state: 'queued' }); // answered at its bound, and not refused: the draft is not restored
    expect(posts).toEqual([1]);
    expect(old.entries().map((d) => d.state)).toEqual(['queued', 'queued']);
    await expect.poll(() => old.entries().map((d) => [d.state, d.code, d.reason]), { timeout: 2000 }).toEqual([['refused', 'moved', WORDS], ['refused', 'moved', WORDS]]);
    expect(await b).toEqual({ key: key(2), state: 'queued' });
    expect(posts).toEqual([1]);
  });

  it('settles at the window’s end a send whose post was lost unconfirmed, and one the stream named refused moved refused', async () => {
    let posts = 0;
    const { old } = lanes(async () => {
      posts += 1;
      return posts === 1 ? { kind: 'lost' } : moved; // the first copy may have entered; the retry's `moved` says only that it did not
    });
    const a = old.send('one');
    await expect.poll(() => posts).toBe(2);
    expect(await a).toMatchObject({ key: key(1), state: 'unconfirmed' });
    expect(posts).toBe(2); // no third post: the lane posts nothing more to a bridge that said moved

    const { old: other } = lanes(async () => submitted);
    const b = other.send('two');
    await expect.poll(() => other.entries()[0]?.state).toBe('submitted');
    other.fate(key(1), 'refused', undefined, WORDS, 'moved'); // the race: taken, then refused as the move
    expect(other.entries()[0]).toMatchObject({ state: 'submitted' });
    expect(await b).toMatchObject({ key: key(1), state: 'refused', code: 'moved', reason: WORDS });
  });

  it('carries a send the drain names refused moved to the successor ahead of the one queued behind it and one typed during the move, under rising keys', async () => {
    const { old, posted, repoint } = lanes(async (body) => (seqOf(body) === 1 ? submitted : moved));
    const a = old.send('A'); // taken by the old bridge, its fate not yet named
    const b = old.send('B'); // its first post found the bridge moved
    await expect.poll(() => old.entries().map((d) => d.state)).toEqual(['submitted', 'queued']);
    const next = repoint((body) => {
      queueMicrotask(() => next.fate(body.key as { seq: number }, 'entered', `row-${seqOf(body)}`));
      return submitted;
    });
    const c = next.send('C');
    expect(next.entries().map((d) => [d.key.seq, d.state])).toEqual([[5, 'queued']]); // A and B hold 3 and 4
    next.openGate();
    await new Promise((r) => setTimeout(r, 50));
    expect(posted).toEqual([]); // nothing passes A's place while its fate is unknown
    old.fate(key(1), 'refused', undefined, WORDS, 'moved');
    await expect.poll(() => posted.map((p) => [p.seq, p.text])).toEqual([[3, 'A'], [4, 'B'], [5, 'C']]);
    expect(posted.every((p) => p.launch === 'launch-y')).toBe(true);
    expect(await a).toEqual({ key: key(3), state: 'entered', uuid: 'row-3' }); // the same waiter, following the new key
    expect(await b).toEqual({ key: key(4), state: 'entered', uuid: 'row-4' });
    expect(await c).toEqual({ key: key(5), state: 'entered', uuid: 'row-5' });
    const [oldA, oldB] = old.entries();
    expect(oldA).toEqual({ key: key(1), at: expect.any(String), state: 'refused', reason: WORDS, code: 'moved', resentAs: key(3) });
    expect(oldB).toMatchObject({ key: key(2), state: 'refused', code: 'moved', resentAs: key(4) });
    expect(next.entries().map((d) => [d.key.seq, d.state])).toEqual([[3, 'entered'], [4, 'entered'], [5, 'entered']]);
    expect(next.entries()[0]?.at).toBe(oldA?.at); // a carried send keeps when it was taken
  });

  // M5's Mac run (e2e:lane-a): the successor's bridge not live yet, A's place was decided only when the gate opened, so
  // its old entry read `sending` through the move. A place's condition is settled when it is known, gated or not: the old
  // entry reads refused, moved, `resentAs` its new key at once, and nothing is posted until the gate opens.
  it('settles a carried place’s old entry as soon as its fate is known, while the successor is still gated, and posts nothing until it opens', async () => {
    const { old, posted, repoint } = lanes(async (body) => (seqOf(body) === 1 ? submitted : moved));
    void old.send('A'); // taken by the old bridge, its fate not yet named
    void old.send('B'); // its first post found the bridge moved
    await expect.poll(() => old.entries().map((d) => d.state)).toEqual(['submitted', 'queued']);
    const next = repoint();
    expect(old.entries().map((d) => [d.key.seq, d.state, d.resentAs?.seq ?? null]), 'at the re-point: A held, B carried behind it').toEqual([[1, 'submitted', null], [2, 'queued', null]]);
    old.fate(key(1), 'refused', undefined, WORDS, 'moved');
    expect(old.entries().map((d) => [d.key.seq, d.state, d.code, d.resentAs?.seq ?? null]), 'A named moved: both carried, gated').toEqual([[1, 'refused', 'moved', 3], [2, 'refused', 'moved', 4]]);
    expect(next.entries().map((d) => [d.key.seq, d.state])).toEqual([[3, 'queued'], [4, 'queued']]);
    await new Promise((r) => setTimeout(r, 50));
    expect(posted, 'nothing posted while gated').toEqual([]);
    next.openGate();
    await expect.poll(() => posted.map((p) => [p.seq, p.text])).toEqual([[3, 'A'], [4, 'B']]);
  });

  it('posts what follows a place whose send entered on the old bridge, never its reserved key', async () => {
    const { old, posted, repoint } = lanes(async (body) => (seqOf(body) === 1 ? submitted : moved));
    void old.send('A');
    void old.send('B');
    await expect.poll(() => old.entries().map((d) => d.state)).toEqual(['submitted', 'queued']);
    const next = repoint();
    void next.send('C');
    next.openGate();
    old.fate(key(1), 'entered', 'row-1');
    await expect.poll(() => posted.map((p) => [p.seq, p.text])).toEqual([[4, 'B'], [5, 'C']]);
    expect(old.entries()[0]).toMatchObject({ state: 'entered', uuid: 'row-1' });
    expect(old.entries()[0]).not.toHaveProperty('resentAs');
  });

  it('releases a place the window ends on unconfirmed, and posts what follows it', async () => {
    const { old, posted, repoint } = lanes(async (body) => (seqOf(body) === 1 ? submitted : moved));
    void old.send('A');
    void old.send('B');
    await expect.poll(() => old.entries().map((d) => d.state)).toEqual(['submitted', 'queued']);
    const next = repoint();
    void next.send('C');
    next.openGate();
    old.releaseHeld('the session moved before its old bridge said whether this entered');
    await expect.poll(() => posted.map((p) => p.seq)).toEqual([4, 5]);
    expect(old.entries()[0]).toMatchObject({ state: 'unconfirmed', reason: 'the session moved before its old bridge said whether this entered' });
  });

  it('holds a send whose first post was lost though its retry found the bridge moved: only its key on the stream carries it, once', async () => {
    for (const named of ['moved', 'entered', null] as const) {
      let posts = 0;
      const { old, posted, repoint } = lanes(async () => {
        posts += 1;
        return posts === 1 ? { kind: 'lost' } : moved;
      });
      void old.send('A');
      await expect.poll(() => posts).toBe(2);
      const next = repoint();
      next.openGate();
      await new Promise((r) => setTimeout(r, 50));
      expect(posted).toEqual([]);
      if (named === 'moved') old.fate(key(1), 'refused', undefined, WORDS, 'moved');
      else if (named === 'entered') old.fate(key(1), 'entered', 'row-1');
      else old.releaseHeld('the window ended');
      await new Promise((r) => setTimeout(r, 50));
      expect(posted.map((p) => p.text)).toEqual(named === 'moved' ? ['A'] : []);
      expect(posts).toBe(2); // the old bridge heard nothing after the re-point
      if (named === 'moved') {
        expect(old.entries()[0]).toMatchObject({ state: 'refused', code: 'moved', resentAs: key(2) });
        expect(next.entries().map((d) => [d.key.seq, d.state])).toEqual([[2, 'submitted']]);
      } else {
        expect(old.entries()[0]).toMatchObject({ state: named === 'entered' ? 'entered' : 'unconfirmed' });
        expect(old.entries()[0]).not.toHaveProperty('resentAs');
        expect(next.entries()).toEqual([]);
      }
    }
  });

  it('takes sends while gated and posts none until the successor’s bridge is live; at the window’s end refuses what still waits', async () => {
    const { old, posted, repoint } = lanes(async () => moved);
    const a = old.send('A');
    await expect.poll(() => old.entries()[0]?.state).toBe('queued');
    const next = repoint();
    const c = next.send('C');
    await new Promise((r) => setTimeout(r, 50));
    expect(posted).toEqual([]);
    next.refuseWaiting('the session’s bridge is starting');
    expect(await a).toMatchObject({ key: key(2), state: 'refused', code: 'no-bridge', reason: 'the session’s bridge is starting' });
    expect(await c).toMatchObject({ key: key(3), state: 'refused', code: 'no-bridge' });
    expect(old.entries()[0]).toMatchObject({ state: 'refused', code: 'moved', resentAs: key(2) });
    expect(posted).toEqual([]);
  });

  // M4 review, item 1: the stream's keyed `moved` is conclusive; a resync before the re-point does not undo it.
  it('keeps a key named refused as the move across a resync, and carries it at the re-point', async () => {
    const { old, posted, repoint } = lanes(async () => submitted);
    void old.send('A');
    await expect.poll(() => old.entries()[0]?.state).toBe('submitted');
    old.fate(key(1), 'refused', undefined, WORDS, 'moved');
    old.streamLost(); // the old stream reconnects before the index re-points
    old.snapshotArrived();
    expect(old.entries()[0]).toMatchObject({ state: 'submitted' });
    const next = repoint();
    next.openGate();
    await expect.poll(() => posted.map((p) => [p.seq, p.text])).toEqual([[2, 'A']]);
    expect(old.entries()[0]).toMatchObject({ state: 'refused', code: 'moved', resentAs: key(2) });
  });

  // M4 review round 2, item 1: the keyed `moved` arrives while the post is still out, the stream is lost and resnapped,
  // and the post's answer comes last: the proof still stands.
  it('keeps a key named refused as the move before its post answered, across a resync, against the late answer', async () => {
    const first = deferred<PostResult>();
    const { old, posted, repoint } = lanes(() => first.promise);
    void old.send('A');
    await expect.poll(() => old.entries()[0]?.state).toBe('queued');
    old.fate(key(1), 'refused', undefined, WORDS, 'moved');
    old.streamLost();
    old.snapshotArrived();
    first.resolve(submitted); // the original answer, last
    await new Promise((r) => setTimeout(r, 30));
    expect(old.entries()[0]?.state).not.toBe('unconfirmed');
    const next = repoint();
    next.openGate();
    await expect.poll(() => posted.map((p) => [p.seq, p.text])).toEqual([[2, 'A']]);
    expect(old.entries()[0]).toMatchObject({ state: 'refused', code: 'moved', resentAs: key(2) });
  });

  // M4 review, item 2: a retry still out at the re-point, whatever it is answered, settles nothing: an earlier copy may
  // have entered. Only the key's fate, or the drain's or the window's end, does.
  it('lets no answer to a retry out at the re-point release its place', async () => {
    for (const last of ['lost', 'refused'] as const) {
      const third = deferred<PostResult>();
      let posts = 0;
      const { old, posted, repoint } = lanes(async () => {
        posts += 1;
        return posts < 3 ? { kind: 'lost' } : third.promise; // two lost copies, the final retry out
      });
      void old.send('A');
      void old.send('B');
      await expect.poll(() => posts).toBe(3);
      const next = repoint();
      next.openGate();
      third.resolve(last === 'lost' ? { kind: 'lost' } : { kind: 'answer', status: 200, body: { ok: false, error: 'the session is busy', code: 'busy' } });
      await new Promise((r) => setTimeout(r, 80));
      expect(old.entries()[0]?.state).toBe('queued'); // held: neither unconfirmed nor refused
      expect(posted).toEqual([]); // B does not pass it
      old.fate(key(1), 'refused', undefined, WORDS, 'moved');
      await expect.poll(() => posted.map((p) => p.text)).toEqual(['A', 'B']);
      expect(posts).toBe(3);
    }
  });
});
