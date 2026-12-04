// perf-under-load M7, review round 1 (board 951): a held diff's keep belongs to each hidden surface's hold, apart from
// who holds the diff now, so another surface's plain release never drops what a hidden one kept drawn.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { createHeldDiffs, diffKeys, type HeldDiffState } from './held-diffs';

type Target = { machine: MachineRef; directory: string };
const T: Target = { machine: TEST_MACHINE, directory: '/repo' };
const KEY = `${TEST_MACHINE}\n/repo`;
const answer = { patch: '', files: [{ path: 'a.ts', oldPath: null, insertions: 1, deletions: 0, binary: false }] };

function setup() {
  const fake = fakeClient();
  let state: HeldDiffState = { diffs: new Map(), files: new Map() };
  const diffs = createHeldDiffs<Target>(fake.client, (update) => void (state = { ...state, ...update(state) }), {
    keys: diffKeys((t) => `${t.machine}\n${t.directory}`, '\0'),
    input: (t) => ({ directory: t.directory, scope: 'all' }),
  });
  return { fake, diffs, drawn: () => state.diffs.get(KEY) };
}

describe('a held diff kept by a hidden surface', () => {
  it('stays drawn when another surface’s plain release is the last, in either order', async () => {
    for (const order of ['kept first', 'plain first'] as const) {
      const { fake, diffs, drawn } = setup();
      const hidden = diffs.hold(T);
      await fake.reply('git.diff', answer);
      const other = diffs.hold(T);
      if (order === 'kept first') {
        hidden(true);
        other();
      } else {
        other();
        hidden(true);
      }
      expect(drawn(), order).toMatchObject({ status: 'ok' });
      hidden();
      expect(drawn(), `${order}: given back plainly`).toBeUndefined();
    }
  });

  it('stays drawn while another hidden surface still keeps it, when an older kept hold is given back', async () => {
    const { fake, diffs, drawn } = setup();
    const first = diffs.hold(T);
    await fake.reply('git.diff', answer);
    const second = diffs.hold(T);
    first(true);
    second(true);
    first();
    expect(drawn(), 'the second still keeps it').toMatchObject({ status: 'ok' });
    second();
    expect(drawn()).toBeUndefined();
  });
});
