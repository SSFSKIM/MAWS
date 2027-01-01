// perf-under-load M7, review round 1 (board 951): a held diff's keep belongs to each hidden surface's hold, apart from
// who holds the diff now, so another surface's plain release never drops what a hidden one kept drawn.
import { afterEach, describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { useMachines } from '../../../stores/machines';
import { STUDIO } from '../../../test-support/code-disk';
import { createHeldDiffs, diffKeys, type HeldDiffState } from './held-diffs';

type Target = { machine: MachineRef; directory: string };
const T: Target = { machine: TEST_MACHINE, directory: '/repo' };
const KEY = `${TEST_MACHINE}\n/repo`;
const answer = { patch: '', files: [{ path: 'a.ts', oldPath: null, insertions: 1, deletions: 0, binary: false }] };

function setup(may: () => boolean = () => true) {
  const fake = fakeClient();
  let state: HeldDiffState = { diffs: new Map(), files: new Map() };
  const diffs = createHeldDiffs<Target>(fake.client, (update) => void (state = { ...state, ...update(state) }), {
    keys: diffKeys((t) => `${t.machine}\n${t.directory}`, '\0'),
    input: (t) => ({ directory: t.directory, scope: 'all' }),
    may,
  });
  return { fake, diffs, drawn: () => state.diffs.get(KEY), file: (key: string) => state.files.get(key) };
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

// A new file, and one of a diff past its cap, is read on its own, again after each read of its scope.
describe('a file read on its own, its scope read again', () => {
  const THERE: Target = { machine: OTHER_MACHINE, directory: '/repo' };
  const FILE = `${OTHER_MACHINE}\n/repo\0new.ts`;
  const patch = (line: string) => `diff --git a/new.ts b/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1 @@\n+${line}\n`;
  const hunks = (file: unknown) => JSON.stringify((file as { file?: { hunks: unknown } } | undefined)?.file?.hunks);
  const read = async (may?: () => boolean) => {
    useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE)]);
    const made = setup(may);
    made.diffs.hold(THERE);
    await made.fake.reply('git.diff', answer);
    made.diffs.loadFile(THERE, 'new.ts');
    expect(made.file(FILE)).toEqual({ status: 'loading' });
    await made.fake.reply('git.diff', { ...answer, patch: patch('one') });
    expect(hunks(made.file(FILE))).toContain('+one');
    made.diffs.refresh(THERE);
    await made.fake.reply('git.diff', answer);
    made.diffs.loadFile(THERE, 'new.ts');
    return made;
  };
  afterEach(() => useMachines.getState().applyRoster([]));

  it('stays drawn through a cut link, and takes the next answer', async () => {
    const { fake, diffs, file } = await read();
    expect(hunks(file(FILE))).toContain('+one');
    await fake.fail('git.diff', 'studio is not reachable', 'host_unavailable');
    expect(hunks(file(FILE))).toContain('+one');
    diffs.refresh(THERE); // its watch made again
    await fake.reply('git.diff', answer);
    diffs.loadFile(THERE, 'new.ts');
    await fake.reply('git.diff', { ...answer, patch: patch('two') });
    expect(hunks(file(FILE))).toContain('+two');
  });

  it('stays drawn while its next read is owed', async () => {
    let may = true;
    const { fake, diffs, file } = await read(() => may);
    await fake.reply('git.diff', { ...answer, patch: patch('two') });
    diffs.refresh(THERE);
    await fake.reply('git.diff', answer);
    may = false; // the link is cut: what its machine serves isn't known
    diffs.loadFile(THERE, 'new.ts');
    expect(hunks(file(FILE))).toContain('+two');
    may = true;
    diffs.resume();
    await fake.reply('git.diff', { ...answer, patch: patch('three') });
    expect(hunks(file(FILE))).toContain('+three');
  });

  it('gives way to a refusal', async () => {
    const { fake, file } = await read();
    await fake.fail('git.diff', 'not a file');
    expect(file(FILE)).toMatchObject({ status: 'error', message: 'not a file' });
  });
});
