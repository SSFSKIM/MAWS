// A reply to another machine's session with no tab here (RW10 G3): what is followed for it, how long, and where its words go.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { record, remoteRow } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ipc } from '../ipc/client';
import { forgetUnsent } from '../lane-b/access-forget';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { remoteSessionState } from '../lane-b/test-support/remote-session';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { catchingUpWords } from '@shared/machine/view-words';
import { cancelMessage } from '../intents/again';
import { intentOf } from '../stores/intents';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { clearReplies, putBackReply, sendReply, takeReply, writeReply } from './reply';
import { followToReply, REACH_MS } from './reply-follow';
import { connectReplyHandOver } from './reply-handover';

const given = vi.hoisted(() => vi.fn());
const watched = vi.hoisted(() => new Set<string>());
vi.mock('../lane-a/watches', async (original) => {
  const real = await original<typeof import('../lane-a/watches')>();
  return { ...real, watchLaneA(id: AppSessionId) {
    watched.add(id);
    const off = real.watchLaneA(id, () => {});
    return () => { watched.delete(id); off(); };
  } };
});
vi.mock('../composer/editor/controller', async (original) => ({ ...(await original<object>()), giveBackWords: given }));

const far = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
const [A, B, C] = [far('a'), far('b'), far('c')];
const SENT = { messageUuid: null, disposition: 'sent', queueId: 'q' };
let fake: FakeClient;
const followed = () => (fake.invoked('remote.replying') as { to: string[] }[]).map(({ to }) => to);

beforeEach(() => {
  vi.useFakeTimers();
  resetShellStores();
  resetRemoteLaneBStore();
  clearReplies();
  given.mockReset().mockResolvedValue(undefined);
  fake = fakeClient({ 'remote.replying': undefined, 'laneA.watch': { watch: 'watched' }, 'laneA.unwatch': undefined } as never);
  window.maws = fake.client as unknown as PreloadBridge;
  useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-12-30T10:00:00Z', generation: 0 }, { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-12-30T10:00:00Z', generation: 1 }]);
  useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]), listed: new Map([A, B, C].map((id) => [id, { ...remoteRow(OTHER_MACHINE, id), appId: id }])) });
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('what is followed for a reply', () => {
  it('is what is held, two at most, and nothing on this Mac', () => {
    const offs = [followToReply(at('here' as AppSessionId)), followToReply(A), followToReply(A), followToReply(B), followToReply(C)];
    expect(followed().at(-1)).toEqual([B, C]);
    offs[4]!();
    offs[1]!();
    offs[1]!();
    expect(followed().at(-1), 'A is held twice, and let go once').toEqual([A, B]);
    offs.forEach((off) => off());
    expect(followed().at(-1)).toEqual([]);
  });

  it('is two at most of either kind together', () => {
    const terminal = far('t');
    const row = { ...remoteRow(OTHER_MACHINE, terminal, { lane: 'A' }), appId: terminal };
    useSessions.setState((s) => ({ listed: new Map(s.listed).set(terminal, row) }));
    const offs = [followToReply(terminal), followToReply(A)];
    expect([followed().at(-1), [...watched]]).toEqual([[A], [terminal]]);
    const last = followToReply(B);
    expect([followed().at(-1), [...watched]], 'the terminal, held longest, makes room').toEqual([[A, B], []]);
    last();
    expect([followed().at(-1), [...watched]]).toEqual([[A], [terminal]]);
    offs.forEach((off) => off());
    expect(watched.size).toBe(0);
  });

  it('is refused in words where the machine doesn’t say how the session stands, the words kept', async () => {
    writeReply(A, 'Go on');
    const sent = sendReply(A);
    await act(() => vi.advanceTimersByTimeAsync(REACH_MS));
    await sent;
    expect(fake.invoked('session.send')).toEqual([]);
    expect(followed().at(-1)).toEqual([]);
    expect(takeReply(A)).toBe('Go on');
  });

  it('is not sent by itself where the machine is back only six seconds after the press', async () => {
    writeReply(A, 'Go on');
    const sent = sendReply(A);
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    useSessions.getState().holdUnlisted([record(A)], OTHER_MACHINE);
    act(() => applyRemoteSession(remoteSessionState(A)));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await sent;
    expect(fake.invoked('session.send')).toEqual([]);
    expect(takeReply(A)).toBe('Go on');
  });

  it.each(['current', 'late', 'replaced', 'already live', 'starting', 'question', 'cancel', 'sign out'])('a terminal still catching up when Enter was pressed: %s', async (end) => {
    const id = far('eng-1');
    useSessions.setState({ listed: new Map([[id, { ...remoteRow(OTHER_MACHINE, 'eng-1', { lane: 'A', availability: 'foreign_held' }), appId: id }]]) });
    const link = { state: 'up', carrier: 'relay', member: 'member-1', clientClass: 'native-mac', refusal: null } as const;
    try {
      applyLaneAState(id, laneAState(id, { bridge: end === 'starting' ? 'starting' : 'live', link: { ...link, rights: [], reason: end === 'already live' ? null : catchingUpWords('Studio') } }));
      writeReply(id, 'Go on');
      const pressedAt = Date.now();
      const sent = sendReply(id);
      if (!['already live', 'starting'].includes(end)) await vi.advanceTimersByTimeAsync(end === 'late' ? REACH_MS + 1 : 400);
      expect(fake.invoked('laneA.send')).toEqual([]);
      if (end === 'cancel') {
        const line = await sent;
        expect(line).toBeTruthy();
        await cancelMessage(ipc, intentOf(line!)!, (text) => putBackReply(id, text));
        expect(takeReply(id)).toBe('Go on');
      }
      if (end === 'sign out') forgetUnsent();
      applyLaneAState(id, laneAState(id, {
        launch: ['replaced', 'already live', 'starting'].includes(end) ? 'next' : 'launch-1',
        pending: end === 'question' ? [{ tool: 'AskUserQuestion', request: 'question', session: 'eng-1', input: {} }] : [],
        link: { ...link, rights: [], reason: null },
      }));
      await vi.advanceTimersByTimeAsync(100);
      if (end === 'current') {
        expect(fake.invoked('intent.begin')).toMatchObject([{ pressedAt }]);
        expect(fake.invoked('laneA.send')).toMatchObject([{ shown: 'launch-1', text: 'Go on' }]);
        expect(fake.invoked('laneA.unwatch')).toEqual([]);
        void fake.reply('laneA.send', { key: 'sent', state: 'entered', uuid: 'entry' });
      } else {
        expect(fake.invoked('laneA.send')).toEqual([]);
      }
      await vi.advanceTimersByTimeAsync(REACH_MS);
      const line = await sent;
      if (['already live', 'starting'].includes(end)) expect(takeReply(id)).toBe('Go on');
      else if (end !== 'cancel') {
        expect(line).toBeTruthy();
        expect(takeReply(id)).toBeNull();
        if (end !== 'current') expect(fake.invoked('intent.end')).toMatchObject([{ id: line, is: 'not-sent' }]);
      }
      expect(watched.size).toBe(0);
      expect(fake.invoked('laneA.unwatch')).toHaveLength(1);
    } finally {
      resetLaneAStore();
    }
  });

  it('is held until the send has its end', async () => {
    useSessions.getState().holdUnlisted([record(A)], OTHER_MACHINE);
    applyRemoteSession(remoteSessionState(A));
    writeReply(A, 'Go on');
    const sent = sendReply(A);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(followed()).toEqual([[A]]);
    void fake.reply('session.send', SENT);
    await act(() => vi.advanceTimersByTimeAsync(400));
    await sent;
    expect(followed().at(-1)).toEqual([]);
    expect(takeReply(A)).toBeNull();
  });
});

describe('a reply not sent', () => {
  it('is the writer’s alone: another person who signs in finds neither it nor what became of a send', async () => {
    useSessions.getState().holdUnlisted([record(A)], OTHER_MACHINE);
    applyRemoteSession(remoteSessionState(A));
    const here = at('here' as AppSessionId);
    writeReply(B, 'Half a thought');
    writeReply(here, 'of this Mac');
    writeReply(A, 'Go on');
    const sent = sendReply(A);
    await act(() => vi.advanceTimersByTimeAsync(0));
    forgetUnsent();
    writeReply(A, 'Mine');
    void fake.reply('session.send', SENT);
    await act(() => vi.advanceTimersByTimeAsync(400));
    await sent;
    expect([takeReply(A), takeReply(B), takeReply(here)]).toEqual(['Mine', null, 'of this Mac']);
  });

  it('is not sent for the next person where it still waited for the session', async () => {
    writeReply(A, 'Go on');
    const sent = sendReply(A);
    await act(() => vi.advanceTimersByTimeAsync(100));
    forgetUnsent();
    useSessions.getState().holdUnlisted([record(A)], OTHER_MACHINE);
    act(() => applyRemoteSession(remoteSessionState(A)));
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(await sent).toBeNull();
    expect(fake.invoked('session.send')).toEqual([]);
  });
  it('is in the composer once the session is brought before the person, and in the field no more', () => {
    const off = connectReplyHandOver(ipc);
    writeReply(A, 'Half a thought');
    act(() => useLayout.getState().openTab({ id: 'tab-b', kind: 'session', appSessionId: B } as never));
    expect(given).not.toHaveBeenCalled();
    act(() => useLayout.getState().openTab({ id: 'tab-a', kind: 'session', appSessionId: A } as never));
    expect(given).toHaveBeenCalledTimes(1);
    const [, id, doc, draft] = given.mock.calls[0]!;
    expect([id, JSON.stringify(doc).includes('Half a thought'), draft]).toEqual([A, true, null]);
    expect(takeReply(A)).toBeNull();
    off();
  });
});
