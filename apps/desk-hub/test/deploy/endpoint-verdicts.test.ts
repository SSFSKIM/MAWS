// The endpoint acceptance run's verdicts (deploy/endpoint-verdicts.ts; P5 O10 M11): acceptance 2's lane A and lane B
// rules over a subscription followed across its resumes, the per-item report, and the secrets kept out of every printed
// line.
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ItemReport, laneAProblems, laneBProblems, laneBResume, resumeCursor, Secrets, type LaneBEvent, type LaneBSegment, type PlaneMessage, type Segment } from '../../deploy/endpoint-verdicts.ts';

const row = (sub: string | null, n: number | null, uuid: string): PlaneMessage => ({ kind: 'row', sub, n, body: { row: { uuid, type: 'assistant' }, agentId: null } });
const snap = (rows: string[]): PlaneMessage => ({ kind: 'snapshot', sub: 'E1', n: 0, body: { rows: rows.map((uuid) => ({ uuid })), more: false } });

/** A first subscription under epoch `epoch`: its snapshot at seq 0 holding `before`, then rows numbered on. */
function first(epoch: string, before: string[], rows: string[]): Segment {
  return {
    after: 'first',
    cursor: null,
    expect: 'snapshot',
    subbed: { mode: 'snapshot', epoch, seq: 0 },
    snapshot: { epoch, seq: 0, message: { ...snap(before), sub: epoch } },
    events: rows.map((uuid, i) => ({ epoch, seq: i + 1, message: row(epoch, i + 1, uuid) })),
  };
}

/** A replay after `prev`, continuing its epoch's numbering with `rows`. */
function replay(prev: Segment, after: string, rows: string[], { seqFrom, nFrom }: { seqFrom?: number; nFrom?: number } = {}): Segment {
  const cursor = resumeCursor(prev)!;
  const s = seqFrom ?? cursor.seq + 1;
  const lastN = [...prev.events].reverse().find((e) => typeof e.message.n === 'number')?.message.n as number | undefined;
  const n = nFrom ?? (lastN ?? 0) + 1;
  return {
    after,
    cursor,
    expect: 'replay',
    subbed: { mode: 'replay', epoch: cursor.epoch, seq: cursor.seq },
    snapshot: null,
    events: rows.map((uuid, i) => ({ epoch: cursor.epoch, seq: s + i, message: row(cursor.epoch, n + i, uuid) })),
  };
}

describe('acceptance 2, lane A: a subscription followed across its resumes', () => {
  it('passes a replay that resumes exactly after the cursor, and a snapshot after a restart that holds every row', () => {
    const a = first('E1', ['r0'], ['r1', 'r2']);
    const b = replay(a, 'the hub socket cut', ['r3', 'r4']);
    const c: Segment = {
      after: 'mawsd restart',
      cursor: resumeCursor(b),
      expect: 'snapshot',
      subbed: { mode: 'snapshot', epoch: 'E2', seq: 0 },
      snapshot: { epoch: 'E2', seq: 0, message: { ...snap(['r4', 'r3', 'r2', 'r1', 'r0']), sub: 'E2' } },
      events: [{ epoch: 'E2', seq: 1, message: row('E2', 1, 'r5') }],
    };
    expect(laneAProblems([a, b, c], ['r1', 'r2', 'r3', 'r4', 'r5'])).toEqual([]);
  });

  it('names a lost event by the endpoint’s seq and by sminos’s n', () => {
    const a = first('E1', [], ['r1', 'r2']);
    const b = replay(a, 'the hub deploy', ['r4'], { seqFrom: 4, nFrom: 4 });
    expect(laneAProblems([a, b], ['r1', 'r2', 'r4'])).toEqual(['after the hub deploy: seq 4 where 3 was next (1 lost)', "after the hub deploy: sminos's n 4 where 3 was next"]);
  });

  it('names an event delivered twice, and the row it repeats', () => {
    const a = first('E1', [], ['r1', 'r2']);
    const b = replay(a, 'the hub socket cut', ['r2', 'r3'], { seqFrom: 2, nFrom: 2 });
    expect(laneAProblems([a, b], ['r1', 'r2', 'r3'])).toEqual([
      'after the hub socket cut: seq 2 where 3 was next (a repeat)',
      "after the hub socket cut: sminos's n 2 where 3 was next",
      'after the hub socket cut: the row r2 came twice in epoch E1',
    ]);
  });
});

// ---- lane B ----

const APP = '5b1f0c2e-8d4a-4c3b-9e7f-1a2b3c4d5e6f';
/** The engine host's numbering of launch `launch`: rows `seq` 1.., each with `per` events (idx 0..). */
function numbered(launch: string, rows: number, per = 2): LaneBEvent[] {
  return Array.from({ length: rows * per }, (_, k) => ({ epoch: launch, seq: Math.floor(k / per) + 1, idx: k % per }));
}
/** The `ev`s carrying `events`, each with its own id and seq. */
const evs = (events: LaneBEvent[]) => events.map((e) => ({ ...e, id: `${APP}:${e.epoch}:${e.seq}:${e.idx}`, eventSeq: e.seq as unknown }));
const PARTS = ['status', 'queue', 'pendingItems', 'catalog'];
const STATE = (launch: string) => ({ epoch: launch, seq: 0, parts: PARTS });
/** A first subscription to `launch`: a snapshot from its start, then `events`. */
function firstB(launch: string, events: LaneBEvent[]): LaneBSegment {
  return { after: 'first', cursor: null, expect: 'snapshot', subbed: { mode: 'snapshot', epoch: launch, seq: 0 }, states: [STATE(launch)], snapPages: null, events: evs(events), controls: [], ended: null };
}
/** A replay after `prev` from its cursor, carrying `events`. */
function replayB(prev: LaneBSegment, after: string, events: LaneBEvent[]): LaneBSegment {
  const cursor = laneBResume(prev)!;
  return { after, cursor, expect: 'replay', subbed: { mode: 'replay', ...cursor }, states: [{ ...cursor, parts: PARTS }], snapPages: null, events: evs(events), controls: [], ended: null };
}

describe('acceptance 2, lane B: a subscription followed across its resumes by the engine host’s cursor', () => {
  const L = numbered('lnch0001', 6); // 12 events, two a row

  it('passes a snapshot from the launch’s start, then replays that each go on exactly after the cursor, a row cut in two included', () => {
    const a = firstB('lnch0001', L.slice(0, 5)); // ends inside row 3, after its first event
    const b = replayB(a, 'the hub socket cut', L.slice(5, 9));
    const c = replayB(b, 'mawsd restart', L.slice(9));
    expect(laneBResume(a)).toEqual({ epoch: 'lnch0001', seq: 3, idx: 0 });
    expect(laneBProblems([a, b, c], APP, L)).toEqual([]);
  });

  it('names an event lost across a resume, by its place in the engine host’s numbering', () => {
    const a = firstB('lnch0001', L.slice(0, 5));
    const b = replayB(a, 'the hub deploy', L.slice(6)); // (3, 1) never came
    expect(laneBProblems([a, b], APP, L)).toEqual(['after the hub deploy: (lnch0001, 4, 0) where (lnch0001, 3, 1) was next (1 lost)']);
  });

  it('names an event delivered twice: the rest of a cut row sent again whole', () => {
    const a = firstB('lnch0001', L.slice(0, 5));
    const b = replayB(a, 'the hub socket cut', L.slice(4));
    expect(laneBProblems([a, b], APP, L)).toEqual(['after the hub socket cut: (lnch0001, 3, 0) came again (a repeat)']);
  });

  it('counts the events the engine host numbered that no answer carried, the latest’s tail included', () => {
    const a = firstB('lnch0001', L.slice(0, 10));
    expect(laneBProblems([a], APP, L)).toEqual(['2 of the 12 events the engine host numbered in launch lnch0001 reached no answer of the subscription (first: (lnch0001, 6, 0))']);
  });
});

describe('the report', () => {
  it('passes an item whose every check passed, and names its outstanding clauses under it', async () => {
    const lines: string[] = [];
    const report = new ItemReport(['2', '3'], (l) => lines.push(l));
    await report.check('2', 'lane A over the relay', async () => 'no event lost or doubled');
    await report.check('3', 'a replayed frame', async () => {
      throw new Error('the action ran twice');
    });
    report.outstanding('2', "lane B's live half waits for O3");
    expect(report.summary()).toBe(false);
    expect(lines).toEqual([
      'ok   2 lane A over the relay: no event lost or doubled',
      'FAIL 3 a replayed frame: the action ran twice',
      'PASS 2',
      "  outstanding: lane B's live half waits for O3",
      'FAIL 3',
    ]);
  });

  it('fails an item one of whose expected checks never reported, naming it, and counts them when all did', async () => {
    const lines: string[] = [];
    const report = new ItemReport(['2'], (l) => lines.push(l));
    report.expect('2', ['lane A cut', 'lane B cut', 'lane B verdict']);
    await report.check('2', 'lane A cut', async () => 'replay');
    await report.check('2', 'lane B cut', async () => 'replay');
    expect(report.summary()).toBe(false);
    expect(lines.at(-1)).toBe('FAIL 2: 1 expected check never reported: lane B verdict');
    await report.check('2', 'lane B verdict', async () => 'every event once');
    lines.length = 0;
    expect(report.summary()).toBe(true);
    expect(lines).toEqual(['PASS 2: 3 checks reported, every one of the 3 expected among them']);
  });
});

describe('secrets', () => {
  it('scrubs every secret the run handled out of a printed line, and lists each for the runner’s search', () => {
    const list = join(mkdtempSync(join(tmpdir(), 'ep-secrets-')), 'scan');
    const secrets = new Secrets(list);
    const code = 'smns-enroll-v2.' + 'A'.repeat(60);
    secrets.add(code);
    secrets.add('short');
    secrets.add(undefined);
    secrets.add(code);
    const printed: string[] = [];
    secrets.guard((l) => printed.push(l))(`enroll failed: ${code} refused`);
    expect(printed).toEqual(['enroll failed: <secret> refused']);
    expect(readFileSync(list, 'utf8')).toBe(`${code}\n`);
    expect(statSync(list).mode & 0o777).toBe(0o600);
  });
});
