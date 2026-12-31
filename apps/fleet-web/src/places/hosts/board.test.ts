// One machine's board host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a): each
// row of the hosted store's H7 table "What a store's board host holds to" (docs/doperpowers/plans/2026-12-06-hosted-
// store-h7-components.md, Z7), against a copy and acts a test holds. The real hub's answers to the same presses are
// test/hosts.test.ts's.
import { describe, expect, it } from 'vitest';
import type { Hex64, StoreIndexKind, StoreRead } from 'org-protocol';
import type { BoardActLine } from '@shared/task-board/model';
import { pinTask } from '../../../../../src/renderer/src/task-board/test-support/pin';
import { StoreRefused } from '@shared/store-client/client';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import type { PressAct } from '@shared/store-client/press';
import { boardPresses } from '@shared/store-client/hosts/board';
import { storeBoardHost } from './surface';

const M = 'm-0123456789abcdef';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array<number>(56).fill(0)]);
const SHA = 'a'.repeat(64);

const task = (id: string, body: Record<string, unknown>, bytes: StoreRead['envelope']['bytes'] = []): StoreRead => ({
  envelope: { v: 1, kind: 'task', id, whose: { of: 'machine' }, lapses: null, bytes },
  body,
  digest: id.padEnd(64, '0'),
});

/** A copy of one machine whose `task` kind a test sets, and acts that record what they are handed. */
function rig(status: StoreIndexKind['status'] | null = { on: true, readOnly: false, set: 9 }) {
  const state = {
    records: [] as StoreRead[],
    status,
    presses: [] as CopiedPress[],
    gone: false,
    pressed: [] as PressAct[],
    uploaded: [] as Uint8Array[],
    read: (async () => new Uint8Array()) as (at: { record: string; sha256: string; signal: AbortSignal | undefined }) => Promise<Uint8Array>,
  };
  const machines = (): MachineCopy[] =>
    state.gone
      ? []
      : [{ ref: M, name: 'studio', store: true, indexed: true, heard: null, silent: false, presses: [], kinds: state.status ? [{ kind: 'task', form: 'whole', records: [], listed: '2026-12-05T10:00:00.000Z', status: state.status, private: 0 }] : [] }];
  const host = storeBoardHost({
    machine: M,
    copy: { machines, records: () => state.records, presses: () => state.presses, bytesUrl: (m, kind, record, sha) => `/api/store/m/${m}/bytes/${sha}?kind=${kind}&record=${record}` },
    acts: {
      press: async (act) => (state.pressed.push(act), { sent: 'recorded', press: 'press-0001' }),
      again: () => {},
      cancelPress: async () => ({}),
      upload: async (_m, bytes) => (state.uploaded.push(bytes), SHA as Hex64),
    },
    client: { fileBytes: (_m, sha256, at, _page, signal) => state.read({ record: at.record, sha256, signal }) },
    frames: { frame: async () => ({ ok: false }), open: () => {} },
    log: () => {},
  });
  return { state, host };
}

describe('a store’s board host', () => {
  it('presses one line as one press of kind task: the record its task, no bound, the line as the door takes it, the line’s files as its bytes', async () => {
    const { state, host } = rig({ on: true, readOnly: false, set: 12 });
    state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: true, takesFiles: true })];
    const done: BoardActLine = { v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'done', task: 't1', revision: 2, text: 'shipped', wake: null, files: [{ id: SHA, name: 'a.png' }] } as BoardActLine;
    const seen: BoardActLine = { v: 1, key: '00000000-0000-4000-8000-000000000002', act: 'seen', task: 't2', seq: 4 } as BoardActLine;
    expect(await host.press(done)).toEqual({ sent: 'recorded', press: 'press-0001' });
    await host.press(seen);
    expect(state.pressed).toEqual([
      { machine: M, kind: 'task', record: 't1', bound: null, lines: [done], bytes: [SHA] },
      { machine: M, kind: 'task', record: 't2', bound: null, lines: [seen], bytes: [] },
    ]);
  });

  it('holds a task current where the copy holds it whole: a record the model reads, not a stub, nor one it does not read', () => {
    const { state, host } = rig();
    state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: true }), task('t2', { stub: 'too-large', title: 'big', state: 'open' }), task('t3', { v: 1, task: { id: 't3' }, wakesMaws: true })];
    expect(['t1', 't2', 't3', 't4'].map((id) => host.current(id))).toEqual([true, false, false, false]);
  });

  it('gives no diagram: a closed mermaid fence in a task’s text is drawn as code on Fleet’s origin (S19, V6)', () => {
    expect(rig().host.markdown).toEqual({ diagrams: false });
  });

  it('takes a reopen by S14: the set’s test, with the kind on and not read-only', () => {
    const cases: Array<[StoreIndexKind['status'] | null, boolean]> = [
      [{ on: true, readOnly: false, set: 6 }, true],
      [{ on: true, readOnly: false, set: 5 }, false],
      [{ on: true, readOnly: false, set: null }, false],
      [{ on: true, readOnly: true, set: 9 }, false],
      [{ on: false, readOnly: false, set: 9 }, false],
      [null, false],
    ];
    for (const [status, takes] of cases) expect(rig(status).host.takesReopen, JSON.stringify(status)).toBe(takes);
  });

  it('takes a deferral by S14 as it takes a reopen, from the set whose door takes the deferral a press names (H8’s T7)', () => {
    const cases: Array<[StoreIndexKind['status'] | null, boolean]> = [
      [{ on: true, readOnly: false, set: 12 }, true],
      [{ on: true, readOnly: false, set: 11 }, false], // its door defers, and would refuse a line that names the deferral shown
      [{ on: true, readOnly: true, set: 12 }, false],
      [{ on: false, readOnly: false, set: 12 }, false],
      [null, false],
    ];
    for (const [status, takes] of cases) expect(rig(status).host.takesDefer, JSON.stringify(status)).toBe(takes);
  });

  it('offers a file and a dismissal only where the Mac says its MAWS takes each: one of before says neither under the same set, and refuses both', () => {
    const { state, host } = rig({ on: true, readOnly: false, set: 12 });
    const said = (body: Record<string, unknown>) => {
      state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: true, ...body })];
      return [host.takesFiles, host.takesDismiss];
    };
    expect(said({})).toEqual([false, false]);
    expect(said({ takesFiles: true })).toEqual([true, false]);
    expect(said({ takesFiles: true, takesDismiss: true })).toEqual([true, true]);
    state.status = { on: true, readOnly: true, set: 12 };
    expect([host.takesFiles, host.takesDismiss]).toEqual([false, false]);
  });

  it('gives a file’s bytes at the store’s route for the record that names it; gone where no record names it, or it is served as another kind', async () => {
    const { state, host } = rig();
    state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: false }, [{ sha256: SHA, size: 64, type: 'image/png' }])];
    const signal = new AbortController().signal;
    expect(await host.file!(SHA, 'image/png', signal)).toMatchObject({ ok: true, url: `/api/store/m/${M}/bytes/${SHA}?kind=task&record=t1` });
    expect(await host.file!(SHA, 'video/mp4', signal)).toEqual({ ok: false, why: 'gone' });
    expect(await host.file!('b'.repeat(64), 'image/png', signal)).toEqual({ ok: false, why: 'gone' });
  });

  it('reads a linked copy whole for the record that names it, its kind from its bytes alone; gone where no record or the hub holds it, and failed where it could not be read', async () => {
    const { state, host } = rig();
    const signal = new AbortController().signal;
    state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: false }, [{ sha256: SHA, size: 64, type: 'application/octet-stream' }])];
    const asked: unknown[] = [];
    const notes = new TextEncoder().encode('# Notes <script>');
    state.read = async (at) => (asked.push(at), notes);
    expect(await host.linked!(SHA, signal)).toEqual({ ok: true, kind: 'text/plain', bytes: notes });
    expect(asked).toEqual([{ record: 't1', sha256: SHA, signal }]); // the signal ends the transfer once the reader closes
    expect(await host.linked!('b'.repeat(64), signal)).toEqual({ ok: false, why: 'gone' });
    state.read = () => Promise.reject(new StoreRefused(404, 'not-found'));
    expect(await host.linked!(SHA, signal)).toEqual({ ok: false, why: 'gone' });
    state.read = () => Promise.reject(new Error('no network'));
    expect(await host.linked!(SHA, signal)).toEqual({ ok: false, why: 'failed' });
  });

  it('stages a chosen file by uploading its bytes, answering their SHA-256 and kind; refuses a kind it cannot attach before a byte is sent, and stages nothing once the part no longer takes acts', async () => {
    const { state, host } = rig({ on: true, readOnly: false, set: 12 });
    state.records = [task('t1', { v: 1, task: pinTask(), wakesMaws: true, takesFiles: true })];
    expect(await host.stage!(new Blob([PNG]))).toEqual({ ok: true, file: { id: SHA, kind: 'image/png', bytes: PNG.byteLength } });
    expect(state.uploaded).toEqual([PNG]);
    expect(await host.stage!(new Blob([new Uint8Array(64)]))).toMatchObject({ ok: false, why: 'kind' });
    const admitted = host.admit!();
    expect(admitted()).toBe(true);
    state.status = { on: true, readOnly: true, set: 12 };
    expect(admitted()).toBe(false);
    expect(await host.stage!(new Blob([PNG]), admitted)).toMatchObject({ ok: false, why: 'failed' });
    state.status = { on: true, readOnly: false, set: 12 };
    state.gone = true; // the session ended: the copy holds nothing
    expect(await host.stage!(new Blob([PNG]))).toMatchObject({ ok: false, why: 'failed' });
    expect(state.uploaded).toHaveLength(1);
  });
});

describe('the board part’s presses', () => {
  it('are the copy’s presses of the kind, each line read as the door takes it, null where it is not one line the model reads', () => {
    const { state } = rig();
    const done = { v: 1, key: '00000000-0000-4000-8000-000000000001', act: 'done', task: 't1', revision: 2, text: '', wake: null };
    state.presses = [
      { key: 'press-0001', record: 't1', recorded: null, lines: [done], standing: { state: 'unknown' } },
      { key: 'press-0002', record: 't1', recorded: '2026-12-05T10:00:00.000Z', lines: [{ key: 'x', act: 'fly' }], standing: { state: 'waiting' } },
      { key: 'press-0003', record: 't1', recorded: '2026-12-05T10:00:00.000Z', lines: null, standing: { state: 'handed' } },
    ];
    const copy = { presses: (machine: string, kind: string) => (machine === M && kind === 'task' ? state.presses : []) };
    expect(boardPresses(copy, M).map((p) => p.lines)).toEqual([[done], null, null]);
    expect(boardPresses(copy, M)).toBe(boardPresses(copy, M));
  });
});
