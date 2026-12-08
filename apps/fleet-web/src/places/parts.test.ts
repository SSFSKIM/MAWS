// Each machine's part as the components take it (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a;
// the hosted store's H7, Z7's "What Z7 asks of Fleet Web's store layer", its first row): a part for each machine that
// serves the store, its copy as the index says it for the kind, and its presses in the unit's line.
import { describe, expect, it } from 'vitest';
import type { StoreIndexKind } from 'org-protocol';
import type { CopiedPress, MachineCopy } from '../store/copy';
import { partsOf, unitPresses } from './parts';

const kind = (name: string, status: StoreIndexKind['status'], extra: Partial<StoreIndexKind> = {}): StoreIndexKind =>
  ({ kind: name, form: 'whole', records: [], listed: '2026-12-05T09:00:00.000Z', status, private: 2, ...extra }) as StoreIndexKind;
const machine = (ref: string, changes: Partial<MachineCopy> = {}): MachineCopy => ({ ref, name: ref.slice(2), store: true, indexed: true, heard: '2026-12-05T10:00:00.000Z', silent: false, kinds: [], presses: [], ...changes });

describe('the parts of a kind', () => {
  it('are the machines that serve the store, each with its copy of the kind: its list’s time, its last call, gone, and its status and private count', () => {
    const parts = partsOf(
      [
        machine('m-studio', { kinds: [kind('task', { on: true, readOnly: false, set: 9 }), kind('question', { on: true, readOnly: true, set: 4 })] }),
        machine('m-loft', { store: false }),
        machine('m-attic', { silent: true, heard: null }),
      ],
      'task',
    );
    expect(parts).toEqual([
      { machine: { ref: 'm-studio', name: 'studio' }, copy: { listed: '2026-12-05T09:00:00.000Z', heard: '2026-12-05T10:00:00.000Z', gone: false, on: true, readOnly: false, set: 9, private: 2 } },
      { machine: { ref: 'm-attic', name: 'attic' }, copy: { listed: null, heard: null, gone: true, on: false, readOnly: false, set: null, private: 0 } },
    ]);
  });
});

describe('a part’s presses in a unit’s line', () => {
  const press = (key: string, lines: CopiedPress['lines']): CopiedPress => ({ key, record: 't1', recorded: null, lines, standing: { state: 'unknown' } });
  const read = unitPresses((lines) => (lines.every((l) => typeof l.n === 'number') ? lines.map((l) => l.n as number) : null));

  it('reads each press’s lines into the unit’s, null where they are not its lines or none are held', () => {
    const presses = [press('p-1', [{ key: 'a', n: 1 }]), press('p-2', [{ key: 'b', n: 'x' }]), press('p-3', null)];
    expect(read(presses).map((p) => p.lines)).toEqual([[1], null, null]);
    expect(read(presses)[0]).toMatchObject({ key: 'p-1', record: 't1', recorded: null, standing: { state: 'unknown' } });
  });

  it('leaves out a press that names no record: it is no unit’s', () => {
    expect(read([{ ...press('p-1', [{ key: 'a', n: 1 }]), record: null }, press('p-2', null)]).map((p) => p.key)).toEqual(['p-2']);
  });

  it('answers the same list for the same copy’s list, and a new one when the copy’s moved', () => {
    const presses = [press('p-1', [{ key: 'a', n: 1 }])];
    expect(read(presses)).toBe(read(presses));
    expect(read([...presses])).not.toBe(read(presses));
  });
});
