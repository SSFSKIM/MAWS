// What became of the messages a conversation sent, as its machine says it (RW10 G7): asked for while the conversation is
// drawn, read again at each word that it changed and whenever its machine is back, and nothing at all of it where that
// machine is older or refuses it.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { FateMessage } from '@shared/sessions/fates';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import type { MachineState } from '@shared/ipc/schema/machines';
import { useMachines } from '../../stores/machines';
import { hostStatus } from '../../test-support/host-status';
import { useTranscriptStore } from '../../stores/transcript';
import { fateLookupOf, refKey } from '../model/fates';
import { useMessageFates } from './message-fates';

const page = vi.hoisted(() => ({ client: null as unknown as MawsBridge }));
vi.mock('../../ipc/client', async (importOriginal) => ({ ...(await importOriginal<object>()), ipc: { invoke: (...args: never[]) => (page.client.invoke as (...a: never[]) => unknown)(...args), on: (...args: never[]) => (page.client.on as (...a: never[]) => unknown)(...args) } }));

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);
const message = (step: string, n = 11): FateMessage => ({ id: `m:${n}`, project: 'atlas', ref: `0c0f3f0e:${n}`, at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: 's-2', alias: 'planner', step }] });
const listing = (...messages: FateMessage[]) => ({ session: 'eng-a', messages });
const E = { ref: '0c0f3f0e:11', project: 'atlas' };

let fake: ReturnType<typeof fakeClient>;
const held = (key: string = A) => useTranscriptStore.getState().entries[key]?.state.fates?.get(refKey(E))?.[0]?.to[0]?.step ?? null;
/** The machine's answer to what is asked next: the following first, then the reading. */
const answered = async (value: unknown) => {
  if (fake.pending('session.fates.follow') > 0) await act(() => fake.reply('session.fates.follow', undefined));
  await act(() => fake.reply('session.fates', value));
};
const follows = () => fake.invoked('session.fates.follow').map((input) => (input as { on: boolean }).on);

beforeEach(() => {
  fake = fakeClient();
  page.client = fake.client;
  for (const key of [A, `${A}:agent`]) void useTranscriptStore.getState().attach(key, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) });
});
afterEach(() => {
  cleanup();
  for (const key of [A, `${A}:agent`]) useTranscriptStore.getState().drop(key);
});

describe('what became of a conversation’s messages', () => {
  it('is followed, read, and read again at each word that it changed, until the conversation is no longer drawn', async () => {
    const { unmount } = renderHook(() => useMessageFates(A, A));
    expect(fake.invoked('session.fates.follow')).toEqual([{ appSessionId: A, on: true }]);
    expect(fake.invoked('session.fates')).toEqual([]); // read once it is followed, so that no change falls between
    await answered(listing(message('left')));
    expect(held()).toBe('left');
    await act(() => fake.event('session.fatesChanged', { appSessionId: B }));
    expect(fake.invoked('session.fates')).toHaveLength(1);
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await answered(listing(message('entered')));
    expect(held()).toBe('entered');
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await answered(listing(message('left'))); // the right to know ended: the further step is taken back
    expect(held()).toBe('left');
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await answered(listing());
    expect(held()).toBeNull();
    unmount();
    expect(follows()).toEqual([true, false]);
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    expect(fake.invoked('session.fates')).toHaveLength(4);
  });

  it('reads once more for the changes told while it reads, and gives nothing an older reading said', async () => {
    renderHook(() => useMessageFates(A, A));
    await answered(listing(message('left')));
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    expect(fake.invoked('session.fates')).toHaveLength(2);
    await answered(listing(message('there')));
    expect(held()).toBe('left'); // more changed since it was asked: what it says may be taken back already
    await answered(listing(message('handed')));
    expect(held()).toBe('handed');
    expect(fake.invoked('session.fates')).toHaveLength(3);
  });

  it('is taken back from one who stopped being the session’s owner while they look, whatever a read from before still says', async () => {
    renderHook(() => useMessageFates(A, A));
    await answered(listing(message('entered')));
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await act(() => fake.event('session.fatesChanged', { appSessionId: A })); // the word that the right ended
    await answered(listing(message('answered')));
    expect(held()).toBe('entered');
    await act(() => fake.fail('session.fates', 'session.fates: refused grade by machine mini', 'internal'));
    expect(held()).toBeNull();
  });

  it('leaves the conversation with its last view, so that a view that comes back and is refused shows nothing of before', async () => {
    const first = renderHook(() => useMessageFates(A, A));
    const again = renderHook(() => useMessageFates(A, A));
    await answered(listing(message('answered')));
    first.unmount();
    expect(held()).toBe('answered');
    again.unmount();
    expect(held()).toBeNull();
    renderHook(() => useMessageFates(A, A));
    while (fake.pending('session.fates.follow') > 0) await act(() => fake.reply('session.fates.follow', undefined)); // the letting go, then the asking anew
    await act(() => fake.fail('session.fates', 'session.fates: refused grade by machine mini', 'internal'));
    expect(held()).toBeNull();
  });

  it('gives a view that joins what is known, nothing included', async () => {
    renderHook(() => useMessageFates(A, A));
    await answered(listing());
    act(() => useTranscriptStore.getState().setFates(`${A}:agent`, fateLookupOf([message('answered')])));
    renderHook(() => useMessageFates(`${A}:agent`, A));
    expect(held(`${A}:agent`)).toBeNull();
  });

  it('is asked once for a session drawn twice, given to each, and let go with the last', async () => {
    const first = renderHook(() => useMessageFates(A, A));
    await answered(listing(message('left')));
    const second = renderHook(() => useMessageFates(`${A}:agent`, A));
    expect([held(A), held(`${A}:agent`)]).toEqual(['left', 'left']);
    expect(fake.invoked('session.fates.follow')).toHaveLength(1);
    first.unmount();
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await answered(listing(message('entered')));
    expect(held(`${A}:agent`)).toBe('entered');
    expect(follows()).toEqual([true]);
    second.unmount();
    expect(follows()).toEqual([true, false]);
  });

  it('is asked again of another machine once its link is up as another generation, and not as it goes down', async () => {
    const R = addressOf(OTHER_MACHINE, 'app-r') as AppSessionId;
    const link = (state: MachineState['state'], generation: number) => act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'studio', local: false, state, since: '2026-11-01T00:00:00.000Z', generation }]));
    link('up', 1);
    renderHook(() => useMessageFates(A, R));
    expect(follows()).toEqual([true]);
    await answered(listing(message('left')));
    link('down', 1);
    expect([follows(), held()]).toEqual([[true], 'left']);
    link('up', 2);
    expect(follows()).toEqual([true, true]);
    await answered(listing(message('entered')));
    expect(held()).toBe('entered');
    act(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));
  });

  it('is nothing, and no error, where the machine doesn’t know of it or refuses it; and is asked again when the machine is back', async () => {
    renderHook(() => useMessageFates(A, A));
    await answered(listing(message('entered')));
    await act(() => fake.event('host.status', hostStatus()));
    expect(follows()).toEqual([true, true]);
    await act(() => fake.fail('session.fates.follow', 'unknown command: session.fates.follow', 'unknown_command'));
    expect(held()).toBe('entered');
    await act(() => fake.fail('session.fates', 'unknown command: session.fates', 'unknown_command'));
    expect(held()).toBeNull();
    await act(() => fake.event('host.status', hostStatus()));
    await answered(listing(message('answered')));
    expect(held()).toBe('answered');
    // away for a moment: what it said last stands until it is back
    await act(() => fake.event('session.fatesChanged', { appSessionId: A }));
    await act(() => fake.fail('session.fates', 'mini is not reachable', 'host_unavailable'));
    expect(held()).toBe('answered');
  });
});
