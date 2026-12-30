// What the app says of a chat's folder on another machine, and whether anything may be sent there (RW9 F2,
// docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, "Coming and going").
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { FOLDER_REASONS, type FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { forgetFolders, sayFolder, type NoFolder } from '../ipc/place';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { STUDIO } from '../test-support/code-disk';
import { resetShellStores } from '../test-support/shell-stores';
import { placeWords } from './folder-words';
import { PlaceLine } from './PlaceLine';
import { holdsSend, placeStateOf } from './place-state';
import { resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from './spawn-target';

const CHAT = at('draft-1' as AppSessionId);
const OPEN: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/Users/me/code/atlas', key: null, folder: { path: '/Users/me/code/atlas', id: 'i', binding: 'f1.x' } };
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const machine = (over: Partial<MachineState> = {}) => STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY], ...over });
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));
const choose = (target: SpawnTarget | null) => act(() => useRemoteSpawn.getState().choose(CHAT, target));
const refuse = (reason: FolderReason) => act(() => sayFolder(CHAT, OPEN, { at: 'refused', reason }));
const said = () => {
  const state = placeStateOf(CHAT)!;
  const { words, on = '', act: press } = placeWords(state);
  return [words + on, press === null ? null : `${press.label} (${press.does})`, holdsSend(state)];
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  resetShellStores();
  resetSpawnTargets();
  forgetFolders();
  useMachines.setState({ machines: new Map(), roster: 'unread', left: new Map() });
  useHubAccess.setState({ standing: null });
});
afterEach(() => {
  cleanup();
  resetSpawnTargets();
  forgetFolders();
  useHubAccess.setState({ standing: null });
  vi.useRealTimers();
});

const WHERE = '~/code/atlas on studio';

describe('a folder on another machine, before the chat starts', () => {
  it('is nothing for a chat on this Mac', () => {
    expect(placeStateOf(CHAT)).toBeNull();
    expect(holdsSend(null)).toBe(false);
  });

  it('is only named while nobody has said anything: no roster yet, a link on its way, one gone for less than a minute, a folder being asked for', () => {
    choose(OPEN);
    expect(said()).toEqual([WHERE, null, false]);
    for (const over of [{ state: 'connecting', generation: 0 }, { state: 'down', since: ago(20_000) }] as Partial<MachineState>[]) {
      roster(machine(over));
      expect(placeStateOf(CHAT)!.is).toBe('waiting');
      expect(said()).toEqual([WHERE, null, false]);
    }
    roster(machine());
    expect(placeStateOf(CHAT)!.is).toBe('here');
    expect(said()).toEqual([WHERE, null, false]);
    act(() => sayFolder(CHAT, OPEN, { at: 'opening', answer: Promise.resolve(null) }));
    expect(said()).toEqual([WHERE, null, false]);
  });

  it('waits for a machine that is away, and doesn’t ask for a press', () => {
    choose(OPEN);
    roster(machine({ state: 'down', since: ago(3_600_000) }));
    const [words, press, held] = said();
    expect(words).toMatch(/^studio doesn’t answer/);
    expect([press, held]).toEqual([null, true]);
  });

  it('says a machine left, by the machine and not its name', () => {
    choose(OPEN);
    roster();
    expect(said()).toEqual(['studio is no longer one of your machines', 'Discard (discard)', true]);
    roster(machine({ ref: 'mch_a_new_studio_0001' as MachineRef })); // enrolled again, or another one of that name
    expect(said()).toEqual(['The studio this folder was on is no longer one of your machines', 'Discard (discard)', true]);
    act(() => useHubAccess.setState({ standing: 'signed-out' }));
    expect(said()).toEqual(['This Mac is signed out, so it can’t reach studio', null, true]);
  });

  it('goes by the name the machine has now', () => {
    choose(OPEN);
    roster(machine({ name: 'studio-2' }));
    expect(said()[0]).toBe('~/code/atlas on studio-2');
  });

  // [what the machine said, the line, the press, whether Send waits]
  it.each<[FolderReason, string, string | null, boolean]>([
    ['gone', 'This folder isn’t on studio any more', 'Choose another… (choose)', true],
    ['replaced', 'Another folder is in its place now', 'Open this one (again)', true],
    ['unconfirmed', 'Is this still your folder?', 'Yes, open it (again)', true],
    ['unreadable', 'studio can’t read this folder right now', 'Try again (again)', true],
    ['enrollment', 'Who can use studio changed', 'Open again (again)', true],
    ['owners-only', 'Only studio’s owners can open a folder there', null, true],
    ['protected', 'macOS protects this folder on studio', 'Open it (again)', true],
    ['no-folder', 'There is no folder there on studio', 'Choose another… (choose)', true],
    ['outside-home', 'This isn’t in studio’s home folder', 'Choose another… (choose)', true],
    ['symlink-escape', 'This folder links out of the home folder', 'Choose another… (choose)', true],
    ['out-of-reach', WHERE, null, false], // a chat starts there all the same
    ['repository-replaced', 'Another repository is here now', 'Open again (again)', false],
  ])('%s', (reason, words, press, held) => {
    choose(OPEN);
    roster(machine());
    refuse(reason);
    expect(said()).toEqual([words, press, held]);
  });
  it('has words for every reason a machine gives', () => {
    choose(OPEN);
    roster(machine());
    for (const reason of FOLDER_REASONS) {
      refuse(reason);
      expect(said()[0], reason).not.toBe('');
    }
  });

  it.each<[NoFolder, Partial<SpawnTarget>, Partial<MachineState>, string, boolean]>([
    ['home', { checkout: HOME_CHECKOUT }, {}, 'studio’s home folder', false],
    ['older', {}, { capabilities: [] }, 'Update MAWS on studio to open this folder', false], // it starts there as before
  ])('%s: a chat can start there', (what, target, over, words, held) => {
    choose({ ...OPEN, folder: undefined, ...target });
    roster(machine(over));
    expect(placeStateOf(CHAT)).toMatchObject({ is: 'no', what });
    expect(said()).toEqual([words, null, held]);
  });

  it('a machine alone: asks for a folder there, where its MAWS opens one', () => {
    choose({ machine: OTHER_MACHINE, name: 'studio', checkout: null, key: null }); // also what a member's change leaves of a chat that had a folder there
    roster(machine());
    expect(said()).toEqual(['No folder on studio yet', 'Open folder… (choose)', false]);
    roster(machine({ capabilities: [] }));
    expect(said()).toEqual(['No folder on studio yet', null, false]);
  });

  it('the line is there from the first moment, and says what the state says', () => {
    choose(OPEN);
    render(<PlaceLine appSessionId={CHAT} />);
    const line = () => screen.getByRole('status');
    expect(line().textContent).toBe(WHERE);
    roster(machine({ state: 'down', since: ago(20_000) }));
    expect(line().textContent).toBe(WHERE);
    act(() => void vi.advanceTimersByTime(41_000)); // its minute is over
    expect(line().textContent).toContain('studio doesn’t answer');
    act(() => screen.getByRole('button', { name: 'See studio' }).click());
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
    act(() => useLayout.setState({ destination: null }));
    roster(machine());
    expect(screen.queryByRole('button', { name: 'See studio' })).toBeNull();
    refuse('replaced');
    expect(screen.getByRole('button', { name: 'Open this one' })).toBeTruthy();
    choose(null);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
