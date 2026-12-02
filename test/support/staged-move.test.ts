// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M5): the staged move `e2e:lane-a` plays is the
// recorded one. Its successor's copy of the old chain is what the worker wrote in M0's `plain` set, and the real parser
// reads the stage as it reads the recording: the old transcript continued in the successor, with nothing written after
// its row, and the successor sharing the old conversation's root.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { summarize } from '../../src/engine-host/fs/summarize';
import { slugOf } from '../../src/engine-host/fs/paths';
import { recordedMove } from './bg-move';
import { park, registerWorker, seam, stagedMove, successorRows, writeSuccessor } from './staged-move';
import { StoreFixture } from './store-fixture';

type Row = Record<string, unknown>;
const rowsOf = (path: string): Row[] => readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Row);
const summaryOf = (path: string, cwd: string) => {
  const bytes = readFileSync(path);
  return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, path, slugOf(cwd));
};

describe('the staged move', () => {
  let store: StoreFixture;
  beforeEach(async () => (store = await StoreFixture.create()));
  afterEach(() => store.dispose());

  it('copies the old chain into the successor as M0’s `plain` set recorded it', () => {
    const { x, y, transcript } = recordedMove('plain');
    const recorded = rowsOf(transcript(y));
    const old = rowsOf(transcript(x));
    const ids = new Set(old.flatMap((row) => (typeof row.uuid === 'string' ? [row.uuid] : [])));
    const fields = (row: Row) => ({ uuid: row.uuid, parentUuid: row.parentUuid, timestamp: row.timestamp, type: row.type, sessionId: row.sessionId, sessionKind: row.sessionKind, requestSessionId: row.requestSessionId });
    const copied = recorded.filter((row) => typeof row.uuid === 'string' && ids.has(row.uuid));
    const staged = successorRows(stagedMove(x, y, '/scratch/work'), old).filter((row) => typeof row.uuid === 'string');
    expect(staged.map(fields)).toEqual(copied.map(fields));
    expect(staged.length).toBeGreaterThan(0);
  });

  it('reads, through the real parser, as the old session continued in its successor, which shares its root', async () => {
    const cwd = '/work/staged';
    const move = stagedMove('4bdcf0aa-38c7-44c1-b663-ae13640302dd', '37b56526-de2c-47fe-8a32-250a2a2166a2', cwd);
    const base = { cwd, isSidechain: false, userType: 'external', version: '2.1.333' };
    const old: Row[] = [
      { ...base, type: 'user', uuid: 'u-1', parentUuid: null, sessionId: move.x, timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'Tell me a story.' } },
      { ...base, type: 'assistant', uuid: 'a-1', parentUuid: 'u-1', sessionId: move.x, timestamp: '2026-12-01T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Once.' }] } },
      { type: 'last-prompt', sessionId: move.x },
    ];
    const path = await store.addTranscript(cwd, move.x, old.map((row) => JSON.stringify(row)));
    await park(store, move, { pid: 4242, record: { pid: 4242, sessionId: move.x, cwd, kind: 'interactive' } });
    await seam(store, move, '2026-12-01T10:00:05.000Z');
    await store.appendLines(path, [JSON.stringify({ type: 'cost-state', sessionId: move.x })]); // bookkeeping after the row is no divergence
    await registerWorker(store, move, { pid: 5151 });
    expect(summaryOf(path, cwd)).toMatchObject({ continuedIn: move.y, continuedThenWrote: false, rootUuid: 'u-1' });
    expect(JSON.parse(readFileSync(`${store.paths.sessions}/4242.json`, 'utf8'))).toMatchObject({ sessionId: move.x, parkedJobId: move.job });
    expect(JSON.parse(readFileSync(`${store.paths.jobs}/${move.job}/state.json`, 'utf8'))).toMatchObject({ sessionId: move.y, state: 'working' });
    expect(JSON.parse(readFileSync(`${store.paths.sessions}/5151.json`, 'utf8'))).toMatchObject({ sessionId: move.y, kind: 'bg', jobId: move.job });
    const next = await writeSuccessor(store, move, successorRows(move, rowsOf(path), [{ ...base, type: 'user', uuid: 'u-2', parentUuid: 'a-1', sessionId: move.y, timestamp: '2026-12-01T10:00:09.000Z', message: { role: 'user', content: 'And then?' } }]));
    const successor = summaryOf(next, cwd);
    expect(successor).toMatchObject({ sessionId: move.y, rootUuid: 'u-1', leafUuid: 'u-2' });
    expect(successor.continuedIn).toBeUndefined();
  });
});
