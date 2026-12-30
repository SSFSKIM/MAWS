// UX wave U10b (M5; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.4, §C.5): the act behind Undo of an
// agent's delete. It goes to the session's machine, also for an artifact the window has never listed, and is sent once
// however often it is pressed.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { artifactMachineOf, resetArtifactMachines } from '../artifacts/machines';
import { deferred, installFakeMain, ok } from '../test-support/code';
import { undeleteSessionArtifact } from './actions';
import { useUndoAct } from './undo-delete';

const DRAFT = '6b0f6b2e-1d7a-4c35-9a59-2f1c0c4f7a11';
let sent: { input: unknown; machine: MachineRef | undefined }[];

beforeEach(() => {
  resetArtifactMachines();
  sent = [];
  installFakeMain((name, input, machine) => {
    if (name !== 'artifacts.undelete') return new Promise(() => {});
    sent.push({ input, machine });
    return ok();
  });
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: unknown }).maws;
});

describe('the undelete', () => {
  it('a session’s row sends it to the session’s machine without inferring a copy', async () => {
    const remote = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    expect(artifactMachineOf(DRAFT)).toBeNull();
    expect(await undeleteSessionArtifact(remote, DRAFT)).toBeNull();
    expect(sent).toEqual([{ input: { artifactId: DRAFT }, machine: OTHER_MACHINE }]);
    expect(artifactMachineOf(DRAFT)).toBeNull();
    sent = [];
    resetArtifactMachines();
    expect(await undeleteSessionArtifact(at('app-l' as AppSessionId), DRAFT)).toBeNull();
    expect(sent.map((s) => s.machine)).toEqual([TEST_MACHINE]);
  });
});

describe('Undo’s act', () => {
  it('is busy while the act runs, sends once however often it is pressed, and keeps the sentence an act ended with until the next press', async () => {
    const runs: ReturnType<typeof deferred<string | null>>[] = [];
    const { result } = renderHook(() =>
      useUndoAct(() => {
        const run = deferred<string | null>();
        runs.push(run);
        return run.promise;
      }),
    );
    act(() => {
      result.current.press();
      result.current.press();
    });
    expect(runs).toHaveLength(1);
    expect(result.current.busy).toBe(true);
    await act(async () => runs[0]!.resolve('Not restored: mini doesn’t answer'));
    expect(result.current).toMatchObject({ busy: false, failure: 'Not restored: mini doesn’t answer' });
    act(() => result.current.press());
    expect(result.current).toMatchObject({ busy: true, failure: null });
    await act(async () => runs[1]!.resolve(null));
    expect(result.current).toMatchObject({ busy: false, failure: null });
  });
});
