// When the folder a chat is set to on another machine is asked after, and as which folder (RW9 F1 and F2;
// docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, "Coming and going"): what the person opened is the
// only folder anything takes for it, unless they press for the one that is there now.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { elsewhereFor, forgetFolders, folderStandingOf, sayFolder } from '../ipc/place';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { installFakeMain, ok } from '../test-support/code';
import { STUDIO } from '../test-support/code-disk';
import { resetShellStores } from '../test-support/shell-stores';
import { connectChosenFolders, LOOK_AGAIN_MS, openChosenFolder } from './chosen-folder';
import { resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from './spawn-target';

const CHAT = at('draft-1' as AppSessionId);
const FOLDER = { path: '/r/atlas', id: 'id-one', binding: 'f1.one' };
const PICKED: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r/atlas', key: null };
const OPENED: SpawnTarget = { ...PICKED, folder: FOLDER };
const machine = (over: Partial<MachineState> = {}) => STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY], ...over });
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 2))));

/** What stands at the path on studio: the folder opened, another one of its name, or none; `refuse`: what the machine says instead. */
let there: { is: 'one' | 'two' | null; refuse: string | null };
let main: ReturnType<typeof installFakeMain>;
const asked = () => main.callsOf('folder.open');
const offs: (() => void)[] = [];
const hooks = { returned: vi.fn() };

beforeEach(() => {
  resetShellStores();
  resetSpawnTargets();
  forgetFolders();
  there = { is: 'one', refuse: null };
  main = installFakeMain((name, input) => {
    if (name !== 'folder.open') return ok();
    const refuse = (reason: string) => ok({ status: 'refused', reason });
    if (there.refuse !== null) return refuse(there.refuse);
    if (input.binding === undefined) return there.is === null ? refuse('no-folder') : ok({ status: 'open', binding: `f1.${there.is}`, id: `id-${there.is}`, path: '/r/atlas', name: 'atlas', repository: null, tools: true });
    if (there.is === null) return refuse('gone');
    return input.binding === `f1.${there.is}` ? ok({ status: 'open', binding: input.binding as string, id: `id-${there.is}`, path: '/r/atlas', name: 'atlas', repository: null, tools: true }) : refuse('replaced');
  });
  useMachines.setState({ machines: new Map(), roster: 'unread', left: new Map() });
  hooks.returned.mockClear();
});
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  resetSpawnTargets();
  forgetFolders();
});
const start = () => offs.push(connectChosenFolders(undefined, hooks));
const choose = (target: SpawnTarget | null) => act(() => useRemoteSpawn.getState().choose(CHAT, target));
const folder = () => useRemoteSpawn.getState().chosen.get(CHAT)?.folder;

describe('after a restart', () => {
  it('asks once its machine is up, for the same folder, and nothing before that', async () => {
    choose(OPENED);
    start();
    roster(machine({ state: 'connecting', generation: 0, capabilities: undefined }));
    await settle();
    expect([asked(), folderStandingOf(CHAT)]).toEqual([[], null]);
    roster(machine());
    expect(folderStandingOf(CHAT), 'the question itself is drawn by nobody').toBeNull();
    await settle();
    roster(machine({ name: 'studio' })); // the roster again, with nothing new
    await settle();
    expect(asked()).toEqual([{ binding: 'f1.one' }]);
    expect([folder(), folderStandingOf(CHAT)]).toEqual([FOLDER, null]);
  });

  it('says what became of it meanwhile', async () => {
    there.is = null;
    choose(OPENED);
    start();
    roster(machine());
    await settle();
    expect(folderStandingOf(CHAT)).toMatchObject({ at: 'refused', reason: 'gone' });
  });
});

describe('a link that was cut', () => {
  it('asks after the folder on each new link, and has what failed meanwhile read again', async () => {
    choose(OPENED);
    roster(machine());
    start();
    await settle();
    hooks.returned.mockClear();
    roster(machine({ state: 'down' }));
    await settle();
    expect(asked()).toHaveLength(1);
    roster(machine({ generation: 2 }));
    await settle();
    expect(asked()).toEqual([{ binding: 'f1.one' }, { binding: 'f1.one' }]);
    expect(hooks.returned).toHaveBeenCalledExactlyOnceWith(CHAT);
  });

  it.each(['replaced', 'unconfirmed', 'enrollment'])('never takes the folder that is there now by itself (%s)', async (reason) => {
    choose(OPENED);
    roster(machine());
    start();
    await settle();
    act(() => sayFolder(CHAT, OPENED, { at: 'refused', reason: reason as never }));
    there.is = 'two';
    roster(machine({ generation: 2 }));
    await settle();
    expect(asked().at(-1)).toEqual({ binding: 'f1.one' });
    expect([folder(), folderStandingOf(CHAT)]).toEqual([FOLDER, { at: 'refused', reason: 'replaced' }]);
    await act(() => openChosenFolder(CHAT)); // the person's press
    expect(asked().at(-1)).toEqual({ path: '/r/atlas' });
    expect(folder()).toMatchObject({ id: 'id-two' });
  });
});

describe('a folder that wasn’t there', () => {
  const gone = async () => {
    there.is = null;
    choose(OPENED);
    roster(machine());
    start();
    await settle();
    expect(folderStandingOf(CHAT)).toMatchObject({ reason: 'gone' });
    main.calls.length = 0;
  };

  it('is looked for again as the person comes back to the window or to the chat, and opens again', async () => {
    await gone();
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(folderStandingOf(CHAT)).toMatchObject({ reason: 'gone' });
    there.is = 'one';
    act(() => useLayout.getState().goTo(CHAT));
    await settle();
    expect(asked()).toEqual([{ binding: 'f1.one' }, { binding: 'f1.one' }]);
    expect(folderStandingOf(CHAT)).toBeNull();
    expect(hooks.returned).toHaveBeenLastCalledWith(CHAT);
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(asked(), 'one that is open is not asked after').toHaveLength(2);
  });

  it('is looked for while the person stays before the chat, which is where they put it back from', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await gone();
      const passes = async () => (act(() => void vi.advanceTimersByTime(LOOK_AGAIN_MS)), await settle());
      await passes();
      expect(asked(), 'nobody looks at the chat').toEqual([]);
      act(() => useLayout.getState().goTo(CHAT));
      await settle();
      main.calls.length = 0;
      await passes();
      expect(folderStandingOf(CHAT), 'what was said stands').toMatchObject({ reason: 'gone' });
      there.is = 'one';
      await passes();
      expect(folderStandingOf(CHAT)).toBeNull();
      expect(hooks.returned).toHaveBeenLastCalledWith(CHAT);
      await passes();
      expect(asked(), 'one that is open is not asked after').toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('isn’t the other one put there', async () => {
    await gone();
    there.is = 'two';
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(folderStandingOf(CHAT)).toMatchObject({ reason: 'replaced' });
    expect(folder()).toEqual(FOLDER);
  });

  it('asks a machine that is away for nothing', async () => {
    await gone();
    roster(machine({ state: 'down' }));
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(asked()).toEqual([]);
  });
});

describe('a machine that left', () => {
  it('is asked for nothing any more, nor is another one of its name', async () => {
    choose(OPENED);
    roster(machine());
    start();
    await settle();
    main.calls.length = 0;
    roster(machine({ ref: 'mch_a_new_studio_0001' as MachineRef }));
    roster(machine({ ref: 'mch_a_new_studio_0001' as MachineRef, generation: 2 }));
    await settle();
    expect(asked()).toEqual([]);
  });
});

it('an answer that comes once another place is chosen says nothing of either', async () => {
  roster(machine());
  start();
  choose(PICKED);
  choose({ ...PICKED, checkout: '/r/notes' });
  there.is = null;
  await settle();
  expect(asked().map((call) => call.path)).toEqual(['/r/atlas', '/r/notes']);
  expect(useRemoteSpawn.getState().chosen.get(CHAT)?.checkout).toBe('/r/notes');
});

describe('answers out of their time', () => {
  it('one about the folder held before says nothing of the one taken since', async () => {
    choose(OPENED);
    roster(machine());
    start();
    await settle();
    there.is = null;
    const late = openChosenFolder(CHAT, { quiet: true });
    choose({ ...PICKED, folder: { path: '/r/atlas', id: 'id-two', binding: 'f1.two' } });
    await act(() => late.then(() => undefined));
    expect([folder()?.id, folderStandingOf(CHAT)]).toEqual(['id-two', null]);
    expect(await late).toBe('passed');
  });

  it('none at all: nothing is taken for confirmed, and it is asked again as the person comes back', async () => {
    choose(OPENED);
    roster(machine());
    main = installFakeMain(() => { throw new Error('timed out'); });
    start();
    await settle();
    expect(hooks.returned).not.toHaveBeenCalled();
    main = installFakeMain(() => ok({ status: 'open', binding: 'f1.one', id: 'id-one', path: '/r/atlas', name: 'atlas', repository: null, tools: true }));
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(asked()).toEqual([{ binding: 'f1.one' }]);
    expect(hooks.returned).toHaveBeenCalledExactlyOnceWith(CHAT);
  });

  it('a refused folder is asked after as the person comes back to the chat from a page over it', async () => {
    choose(OPENED);
    roster(machine());
    act(() => useLayout.getState().goTo(CHAT));
    start();
    await settle();
    act(() => sayFolder(CHAT, elsewhereFor(CHAT)!, { at: 'refused', reason: 'gone' }));
    main = installFakeMain(() => ok({ status: 'open', binding: 'f1.one', id: 'id-one', path: '/r/atlas', name: 'atlas', repository: null, tools: true }));
    act(() => useLayout.getState().openDestination({ kind: 'customize', view: 'mine', show: 'all' }));
    await settle();
    expect(asked()).toEqual([]);
    act(() => useLayout.getState().goTo(CHAT));
    await settle();
    expect([asked(), folderStandingOf(CHAT)]).toEqual([[{ binding: 'f1.one' }], null]);
  });
});
