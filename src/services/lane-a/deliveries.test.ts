// The delivery lane (P5 O9 M2, Interfaces §B "The delivery lane"): one ordered lane per session, one `deliver` in flight,
// each send's seq written before its post, retried under its own key, and each send's fate tracked by its key.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DeliveryFates, DeliveryLane, fileSeqStore, type PostResult } from './deliveries';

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

function laneWith(post: (body: Record<string, unknown>) => Promise<PostResult>, data = userData()) {
  const seqs = fileSeqStore(join(data, 'lane-a', 'deliveries.json'));
  const lane = new DeliveryLane({ writer: 'maws/ref', session: 'sess-1', seqs, launch: () => 'launch-1', post, changed: () => {}, timing });
  return { lane };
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
    expect(again.allocate('sess-2')).toBe(3); // RW6: a fate is asked for by its key alone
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
    expect(await lane.send('one')).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'refused', reason: 'the terminal took it for an older message' });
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

  it('starts above the clock when its file does not parse, so no key falls below a mark already taken', () => {
    const data = userData();
    const file = join(data, 'deliveries.json');
    writeFileSync(file, '{not json');
    const before = Date.now();
    expect(fileSeqStore(file, () => {}).allocate('sess-1')).toBeGreaterThanOrEqual(before);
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
    // RW6: refused `unconfirmed`, the bridge can't say that it didn't enter
    const { lane: unsure } = laneWith(async () => ({ kind: 'answer', status: 200, body: { ok: true, result: { submitted: true } } }));
    void unsure.send('three');
    await new Promise((r) => setTimeout(r, 0));
    unsure.fate({ writer: 'maws/ref', seq: 1 }, 'refused', undefined, 'the engine failed', 'unconfirmed');
    expect(unsure.entries()[0].state).toBe('unconfirmed');
    await new Promise((r) => setTimeout(r, 100));
    expect(posts).toBe(3);
  });

  it('says a send was handed over when its post was out as the stream was lost, once the snapshot and the late answer are both in', async () => {
    const gate = deferred<PostResult>();
    const { lane } = laneWith(() => gate.promise);
    const answer = lane.send('one');
    await expect.poll(() => lane.entries()[0]?.state).toBe('queued');
    lane.streamLost(); // the post is still out
    lane.snapshotArrived();
    gate.resolve(submitted); // the late acknowledgement, no fate with it
    expect(await answer).toEqual({ key: { writer: 'maws/ref', seq: 1 }, state: 'unconfirmed', code: 'handed-over', reason: 'the bridge’s stream was lost before it said whether this entered' });
  });

  // RW6: the bridge names a key it took on the stream too, so three posts whose answers were lost can still be known taken
  it('takes the stream’s word that the terminal has a send whose posts went unanswered, and follows it to its fate', async () => {
    const { lane } = laneWith(async () => ({ kind: 'lost' }));
    expect(await lane.send('one')).toMatchObject({ state: 'unconfirmed' });
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'submitted');
    expect(lane.entries()).toMatchObject([{ state: 'submitted' }]);
    lane.fate({ writer: 'maws/ref', seq: 1 }, 'entered', 'row-1');
    expect(lane.entries()).toMatchObject([{ state: 'entered', uuid: 'row-1' }]);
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
  function lanes(oldPost: (body: Record<string, unknown>) => Promise<PostResult>) {
    const seqs = fileSeqStore(join(userData(), 'lane-a', 'deliveries.json'));
    const windowMs = 300;
    const t = { ...timing, answerMs: 2000 };
    const old = new DeliveryLane({ writer: 'maws/ref', session: 'x', seqs, launch: () => 'launch-x', post: (body) => oldPost(body), changed: () => {}, timing: t, moveWindowMs: windowMs });
    const posted: { seq: number; text: unknown }[] = [];
    const repoint = () => {
      const next = new DeliveryLane({
        writer: 'maws/ref', session: 'y', seqs, launch: () => 'launch-y', changed: () => {}, timing: t, moveWindowMs: windowMs, gated: true,
        post: async (body) => {
          posted.push({ seq: seqOf(body), text: body.text });
          return submitted;
        },
      });
      next.adopt(old);
      return next;
    };
    return { old, posted, repoint };
  }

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

// RW6: main asks about a message after its entry left the session's state, by the key it was first sent under
it('a send’s last end is kept past its entry, through the key it was sent again under', () => {
  const fates = new DeliveryFates();
  const key = (seq: number) => ({ writer: 'maws/ref', seq });
  const at = '2026-12-27T14:05:00Z';
  fates.keep({ key: key(1), at, state: 'refused', code: 'moved', resentAs: key(2) });
  expect(fates.of(key(1), [{ key: key(2), at, state: 'submitted' }])).toMatchObject({ key: key(2), state: 'submitted' });
  fates.keep({ key: key(2), at, state: 'unconfirmed' });
  fates.keep({ key: key(2), at, state: 'entered', uuid: 'row-2' }); // the terminal's later word
  expect(fates.of(key(1), [])).toMatchObject({ key: key(2), state: 'entered', uuid: 'row-2' });
  expect(fates.of(key(3), [])).toBeNull();
});
