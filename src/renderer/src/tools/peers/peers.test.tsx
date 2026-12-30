// The Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6, §10; M2): the list main's answer gives
// (Started by, Started in main's order, the Ended fold), a row's disclosure and its level, the row's state from what
// MAWS knows live, the failures, the revision as the window holds it, and the watch while in view. The store is the
// product singleton over a fake client (`connectPeers`); the sessions, attention and machines stores are seeded directly.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peerEventsOf } from '@shared/engine/peer-envelope';
import { useTranscriptStore } from '../../stores/transcript';
import { builder, uuid } from '../../transcript/model/test-events';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { Peer, PeersRead } from '@shared/peers/model';
import { digest, item, remoteRow } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { panelHost } from '../../panel/host';
import type { PanelToolContext } from '../../panel/tool';
import { useAttention } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { noteServed, resetServedFor } from '../../sessions/share/served-for';
import { useOpenPeers } from './open-peers';
import { peersTool, type PeersHandle } from './PeersTool';
import { connectPeers, usePeers } from './store';
import { setDocumentHidden } from '../../test-support/document-hidden';

const S = at('app-s' as AppSessionId);
const T = at('app-t' as AppSessionId);
const SPAWNER = at('app-lead' as AppSessionId);
const H = at('app-helper' as AppSessionId);
const W = at('app-writer' as AppSessionId);
const SUB = at('app-sub' as AppSessionId);
const FAR = addressOf(OTHER_MACHINE, 'eng-far' as AppSessionId);
const T0 = '2026-12-04T10:00:00.000Z';

const peer = (target: AppSessionId, alias: string, over: Partial<Peer> = {}): Peer => ({
  target, machine: TEST_MACHINE, alias, worksOn: `${alias}'s work`, state: 'idle', released: false, thread: true, local: true, sameMachine: true, firstJoined: T0, spawned: 0, ...over,
});
const read = (revision: number, over: Partial<Extract<PeersRead, { ok: true }>> = {}): PeersRead => ({ ok: true, revision, readAt: T0, spawner: null, spawned: [], ...over });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

let fake: FakeClient;
let off: () => void;
const handles: PeersHandle[] = [];

beforeEach(() => {
  fake = fakeClient({ 'peers.watch': undefined, 'peers.touch': undefined });
  off = connectPeers(fake.client);
  useOpenPeers.setState({ open: new Map() });
  useSessions.setState({ digests: new Map(), listed: new Map() });
  useAttention.setState({ bySession: new Map() });
  useMachines.setState({ machines: new Map(), left: new Map() });
});
afterEach(() => {
  cleanup();
  handles.splice(0).forEach((handle) => handle.dispose());
  off();
});

function Mounted({ state, appSessionId, visible }: { state: PeersHandle; appSessionId: AppSessionId | null; visible: boolean }) {
  const ctx: PanelToolContext = {
    appSessionId, session: null, status: null, pinned: false, visible, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool,
    editorHost: { surface: 'panel', tabId: 'peers:test' },
  };
  const Body = peersTool.render;
  return <Body state={state} ctx={ctx} />;
}

// The tool as the host creates it for `appSessionId`, in view, its watch landed and its first ask waiting.
async function mount(appSessionId: AppSessionId | null = S, visible = true) {
  const handle = peersTool.createState({ appSessionId, session: null, instanceId: 'peers:test', params: {} });
  handles.push(handle);
  const view = render(<Mounted state={handle} appSessionId={appSessionId} visible={visible} />);
  await settle();
  return { handle, rerender: (id: AppSessionId | null, shown = visible) => view.rerender(<Mounted state={handle} appSessionId={id} visible={shown} />) };
}
const answer = async (value: PeersRead, nth?: number) => act(() => fake.reply('peers.list', value, nth));
const rows = (section?: string) => {
  const scope = section === undefined ? document : document.querySelector(`[data-section="${section}"]`)!;
  return [...scope.querySelectorAll('[data-peer-row]')].map((row) => row.querySelector('[data-part="alias"]')!.textContent);
};
const rowOf = (target: AppSessionId) => document.querySelector(`[data-peer-row="${target}"]`) as HTMLElement;
const stateOf = (target: AppSessionId) => rowOf(target).querySelector('[data-part="state"]')!.textContent;

describe('the list', () => {
  it('draws the spawner, the started in main’s order, and the ended folded at first', async () => {
    await mount();
    await answer(read(1, {
      spawner: { kind: 'peer', peer: peer(SPAWNER, 'lead') },
      spawned: [peer(H, 'helper'), peer(W, 'writer'), peer(SUB, 'old', { state: 'ended' })],
    }));
    expect(screen.getByRole('region', { name: 'Started by' })).toBeTruthy();
    expect(rows('spawner')).toEqual(['lead']);
    expect(screen.getByRole('heading', { name: 'Started · 2' })).toBeTruthy();
    expect(rows('started')).toEqual(['helper', 'writer']);
    expect(rowOf(H).querySelector('[data-part="works-on"]')!.textContent).toBe("helper's work");
    const fold = screen.getByRole('button', { name: 'Ended · 1' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(rows('ended')).toEqual([]);
    fireEvent.click(fold);
    expect(rows('ended')).toEqual(['old']);
    expect(stateOf(SUB)).toBe(''); // its heading says it
  });

  it('does not say a session has no peers while its machine, away, is out of the listing', async () => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', since: '2026-11-06T00:00:00Z', generation: 1 } as never]);
    try {
      await mount(addressOf(OTHER_MACHINE, 'app-elsewhere' as AppSessionId));
      await answer(read(1));
      expect(document.querySelector('[data-standing="away"]')?.textContent).toContain('mini doesn’t answer');
      expect(screen.queryByText('No peer sessions')).toBeNull();
    } finally {
      useMachines.getState().applyRoster([]);
    }
  });

  it('says a spawner the reader may not see in one line, and nothing else of it', async () => {
    await mount();
    await answer(read(1, { spawner: { kind: 'withheld' }, spawned: [] }));
    expect(within(screen.getByRole('region', { name: 'Started by' })).getByText('Started by a session not shared with you')).toBeTruthy();
    expect(rows()).toEqual([]);
    expect(screen.queryByText('No peer sessions')).toBeNull();
  });

  it('says it is reading before the first answer, and says so in words when there is no peer', async () => {
    await mount();
    expect(screen.queryByText('No peer sessions')).toBeNull();
    expect(document.querySelector('[data-view="list"]')!.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Reading the peers of this session')).toBeTruthy();
    await answer(read(1));
    expect(screen.queryByText('Reading the peers of this session')).toBeNull();
    expect(screen.getByText('No peer sessions')).toBeTruthy();
  });
});

describe('a remote SpawnThread answer before the listing', () => {
  const engine = '9c01d2e3-0000-4000-8000-000000000001';
  const target = addressOf(OTHER_MACHINE, engine as AppSessionId);
  const hint = `[sminos: started ${target}]`;
  const started = 'Started thread fixer (session 9c01d2e3 on studio): a persistent background Claude session with its own permissions. Address: @acme/9c01d2e3 — reach it with MessageAgent.';
  const request = 'abcd0123456789ef';
  const accepted = `Accepted thread spawn request ${request} for "fixer" (launch still in progress; @fixer is not yet confirmed).`;
  const later = `[sminos] SpawnThread\nsminos: the thread you started with SpawnThread runs: @acme/9c01d2e3 (session 9c01d2e3 on studio). Reach it with MessageAgent to "@acme/9c01d2e3". It reports to you by message; no completion notice will come. [sminos: thread request ${request}]\n${hint}`;
  const pending = () => document.querySelector('[data-pending-spawn]');
  async function shown(answer: string, message?: string, age = 0, session = S) {
    const b = builder(new Date(Date.now() - age - 1000).toISOString());
    b.turn('u1');
    b.toolUse('t1', 'SpawnThread', { prompt: 'Inspect the import', host: 'studio', name: 'fixer' });
    b.result('t1', answer);
    if (message) {
      const content = `<cross-session-message from-name="caller">\n[sminos chat acme 6d0000ff:1 from caller → @you]\n${message}\n</cross-session-message>`;
      // Both the normalizer and backfill deliver a peer's envelope as synthetic alongside its companion.
      b.emit('user.message', { messageUuid: uuid('outcome'), content, isReplay: false, isSynthetic: true, origin: 'peer', bash: null });
      const event = peerEventsOf(content, uuid('outcome'));
      if (event?.kind !== 'peer.message') throw new Error('not a message');
      b.emit('peer.message', event);
    }
    b.end(['u1']);
    await act(() => useTranscriptStore.getState().attach(session, { snapshot: async () => b.events, subscribe: () => () => {} }));
  }
  afterEach(() => {
    act(() => {
      useTranscriptStore.getState().drop(S);
      useTranscriptStore.getState().drop(FAR);
      resetServedFor();
    });
    vi.useRealTimers();
  });

  it('shows the answer even while the first read waits, never opens by alias and gives way only to the projected target', async () => {
    const { handle } = await mount();
    await shown(`${started}\n${hint}`);
    expect(pending()?.textContent).toContain('fixer');
    await answer(read(1));
    expect(screen.queryByText('No peer sessions')).toBeNull();
    expect(pending()?.textContent).toContain('studio');
    expect(pending()?.querySelector('button')).toBeNull();
    const twin = peer(at(engine as AppSessionId), 'fixer');
    act(() => fake.event('peers.changed', { revision: 2, reader: false }));
    await answer(read(2, { spawned: [twin] }));
    expect(pending()).not.toBeNull();
    act(() => fake.event('peers.changed', { revision: 3, reader: false }));
    await answer(read(3, { spawned: [twin, peer(target, 'renamed', { machine: OTHER_MACHINE, local: false, sameMachine: false })] }));
    expect(pending()).toBeNull();
    expect(rows('started')).toEqual(['fixer', 'renamed']);
    fireEvent.click(rowOf(target).querySelector('[data-part="open"]')!);
    expect(handle.snapshot().view).toEqual({ kind: 'peer', target, path: [S] });
    act(() => handle.back());
    act(() => fake.event('peers.changed', { revision: 4, reader: true }));
    await answer(read(4));
    expect(pending()).toBeNull(); // a withdrawn peer isn't starting again
  });

  it('takes the later answer from sminos alone and loses it with access to the transcript', async () => {
    await mount();
    await answer(read(1));
    await shown(accepted, later);
    act(() => useTranscriptStore.getState().expandAll(S));
    const inbound = useTranscriptStore.getState().entries[S]!.rows.find((row) => row.kind === 'agent_message' && row.flow === 'in');
    expect(inbound?.kind === 'agent_message' && inbound.peer?.body).toBe(later.slice('[sminos] SpawnThread\n'.length, -hint.length - 1));
    expect(pending()?.textContent).toContain('fixer');
    expect(pending()?.textContent).toContain('studio');
    act(() => useTranscriptStore.getState().drop(S));
    expect(pending()).toBeNull();
  });

  it.each([
    [started, undefined], [`${started}\n${hint}\nother words`, undefined],
    [accepted, ` ${later}`], [accepted, later.slice('[sminos] SpawnThread\n'.length)],
    [accepted, undefined], [`${started}\n${hint.replace('9c01d2e3', '12345678')}`, undefined],
    [`${started}\n[sminos: started studio/9c01d2e3]`, undefined],
  ])('does not invent a row from old or unmarked words (%#)', async (text, message) => {
    await mount();
    await answer(read(1));
    await shown(text, message);
    expect(pending()).toBeNull();
  });

  it.each(['A', 'B'] as const)('hides a remote caller’s answer until served to this reader (lane %s), also on member change', async (lane) => {
    await mount(FAR);
    await answer(read(1));
    act(() => useSessions.setState({ member: 'alice', listed: new Map([[FAR, { ...remoteRow(OTHER_MACHINE, 'eng-far', { lane, mine: false }), appId: FAR }]]) }));
    await shown(`${started}\n${hint}`, undefined, 0, FAR);
    expect(pending()).toBeNull();
    act(() => noteServed(FAR));
    expect(pending()).not.toBeNull();
    if (lane === 'A') {
      act(() => useSessions.setState({ listed: new Map([[FAR, { ...remoteRow(OTHER_MACHINE, 'eng-far', { lane, mine: false, policyRev: 2 }), appId: FAR }]]) }));
      expect(pending()).toBeNull();
      act(() => noteServed(FAR));
      expect(pending()).not.toBeNull();
    }
    act(() => useSessions.setState({ member: 'bob' }));
    expect(pending()).toBeNull();
    act(() => useSessions.setState({ member: null }));
  });

  it('a missing listing times out without another read, and old history never restarts it', async () => {
    await mount();
    await answer(read(1));
    vi.useFakeTimers();
    await shown(`${started}\n${hint}`);
    expect(pending()?.textContent).toContain('Starting');
    act(() => vi.advanceTimersByTime(61_000));
    expect(pending()?.textContent).toContain('studio hasn’t shown it yet');
    act(() => vi.advanceTimersByTime(60_000));
    expect(pending()).toBeNull();
    act(() => useTranscriptStore.getState().drop(S));
    await shown(`${started}\n${hint}`, undefined, 300_000);
    expect(pending()).toBeNull();
  });
});

describe('a row’s state', () => {
  it('reads what MAWS knows live first: a digest’s turn, then a request waiting, then the listing’s word', async () => {
    await mount();
    await answer(read(1, {
      spawned: [peer(H, 'helper'), peer(W, 'writer', { state: 'working' }), peer(SUB, 'sub', { state: 'stopped' }), peer(FAR, 'far', { machine: OTHER_MACHINE, local: false, sameMachine: false })],
    }));
    expect([stateOf(H), stateOf(W), stateOf(SUB), stateOf(FAR)]).toEqual(['', 'Working', 'Stopped', '']); // the listing's words; nothing for idle
    act(() => {
      useSessions.setState({
        digests: new Map([[H, digest(H, { phase: 'working' })], [W, digest(W, { phase: 'idle' })]]),
        listed: new Map([[FAR, { ...remoteRow(OTHER_MACHINE, 'eng-far', { lane: 'A', state: 'stopped' }), appId: FAR }]]),
      });
      useAttention.setState({ bySession: new Map([[SUB, [item(SUB, 'permission', T0)]]]) });
    });
    expect([stateOf(H), stateOf(W), stateOf(SUB), stateOf(FAR)]).toEqual(['Working', '', 'Approval needed', 'Stopped']);
    expect(rowOf(SUB).querySelector('[data-part="waiting"]')!.getAttribute('data-tone')).toBe('warning');
    expect(rowOf(H).querySelector('[data-part="waiting"]')).toBeNull();
  });

  it('a session MAWS released to save memory reads Stopped, whatever the listing says (acceptance 19)', async () => {
    await mount();
    await answer(read(1, { spawned: [peer(H, 'helper')] }));
    act(() => useSessions.setState({ digests: new Map([[H, digest(H, { phase: 'idle', released: { at: T0, reason: 'idle', limitKiB: null } })]]) }));
    expect(stateOf(H)).toBe('Stopped');
  });
});

describe('a row’s disclosure', () => {
  it('reads (+N) while closed, asks for that peer’s own level only once opened, and forgets it when closed', async () => {
    await mount();
    await answer(read(1, { spawned: [peer(H, 'helper', { spawned: 1 }), peer(W, 'writer')] }));
    expect(rowOf(W).querySelector('[data-part="under"]')).toBeNull();
    const under = rowOf(H).querySelector('[data-part="under"]') as HTMLButtonElement;
    expect(under.textContent).toBe('(+1)');
    expect(under.getAttribute('aria-label')).toBe('1 session started by helper');
    expect(fake.invoked('peers.list')).toEqual([{ appSessionId: S }]); // nothing deeper read before it is opened
    fireEvent.click(under);
    expect(fake.invoked('peers.list')).toEqual([{ appSessionId: S }, { appSessionId: H }]);
    await answer(read(1, { spawned: [peer(SUB, 'sub', { spawned: 2 }), peer(at('app-gone' as AppSessionId), 'gone', { state: 'ended' })] }));
    expect(rows('started')).toEqual(['helper', 'sub', 'writer']); // beneath it; the ended one is on helper's own Peers
    expect(rowOf(SUB).getAttribute('data-depth')).toBe('1');
    expect(under.getAttribute('aria-expanded')).toBe('true');
    expect(under.textContent).toBe(''); // the arrow alone
    expect(fake.invoked('peers.list')).toHaveLength(2); // sub's level waits for its own disclosure
    fireEvent.click(under);
    expect(rows('started')).toEqual(['helper', 'writer']);
    await settle(); // the level is forgotten a microtask later, so a drill-in into it can keep it
    expect(usePeers.getState().answers.has(H)).toBe(false);
  });

  it('names a nested peer’s machine against the panel’s session, not against its parent', async () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, { ref: OTHER_MACHINE, name: 'cloud-a' } as MachineState]]) });
    await mount();
    await answer(read(1, { spawned: [peer(FAR, 'far', { machine: OTHER_MACHINE, local: false, sameMachine: false, spawned: 2 })] }));
    fireEvent.click(rowOf(FAR).querySelector('[data-part="under"]')!);
    const THERE = addressOf(OTHER_MACHINE, 'eng-there' as AppSessionId);
    // main says `sameMachine` against the session each ask names: here far, on the other machine
    await answer(read(1, { spawned: [peer(THERE, 'there', { machine: OTHER_MACHINE, local: false, sameMachine: true }), peer(H, 'home', { sameMachine: false })] }));
    expect(rowOf(THERE).querySelector('[data-part="machine"]')!.textContent).toBe('cloud-a');
    expect(rowOf(H).querySelector('[data-part="machine"]')).toBeNull();
  });

  it('an open disclosure goes once its peer has no live session under it, and that level is asked no more', async () => {
    await mount();
    await answer(read(1, { spawned: [peer(H, 'helper', { spawned: 1 })] }));
    fireEvent.click(rowOf(H).querySelector('[data-part="under"]')!);
    await answer(read(1, { spawned: [peer(SUB, 'sub')] }));
    act(() => fake.event('peers.changed', { revision: 2, reader: false }));
    expect(fake.invoked('peers.list')).toHaveLength(4); // the shown session and helper's level, asked again
    await answer(read(2, { spawned: [peer(H, 'helper', { spawned: 0 })] }), 0);
    await answer(read(2, { spawned: [peer(SUB, 'sub', { state: 'ended' })] }));
    expect(rowOf(H).querySelector('[data-part="under"]')).toBeNull();
    expect(rows('started')).toEqual(['helper']);
    act(() => fake.event('peers.changed', { revision: 3, reader: false }));
    expect(fake.invoked('peers.list').slice(4)).toEqual([{ appSessionId: S }]); // helper's empty level is not asked again
    await answer(read(3, { spawned: [peer(H, 'helper', { spawned: 1 })] }));
    expect(rowOf(H).querySelector('[data-part="under"]')!.getAttribute('aria-expanded')).toBe('true'); // the expansion kept
  });
});

describe('failures', () => {
  it('a listing that could not be read says so, with its reason and Try again, and never an empty list', async () => {
    await mount();
    await answer({ ok: false, revision: 1, why: 'failed', detail: 'sminos could not list the sessions (exit 1).' });
    expect(screen.getByText('Peers could not be read')).toBeTruthy();
    expect(screen.getByText('sminos could not list the sessions (exit 1).')).toBeTruthy();
    expect(screen.queryByText('No peer sessions')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(fake.invoked('peers.touch')).toEqual([{ appSessionId: S }]);
    await answer(read(1, { spawned: [peer(H, 'helper')] }));
    expect(rows('started')).toEqual(['helper']);
  });

  it('a sminos older than S1 says it needs an update, and the list returns by itself once it reads', async () => {
    await mount();
    await answer({ ok: false, revision: 1, why: 'too-old', detail: 'Peers needs sminos 1.83.0 or newer.' });
    expect(screen.getByText('Peers needs a newer sminos')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    act(() => fake.event('peers.changed', { revision: 2, reader: false }));
    await answer(read(2, { spawned: [peer(H, 'helper')] }));
    expect(rows('started')).toEqual(['helper']);
  });
});

describe('the revision', () => {
  it('a raise that says the view could have shrunk empties the list before the next answer; any other leaves it drawn', async () => {
    await mount();
    await answer(read(1, { spawned: [peer(H, 'helper')] }));
    act(() => fake.event('peers.changed', { revision: 2, reader: false }));
    expect(rows('started')).toEqual(['helper']);
    await answer(read(2, { spawned: [peer(H, 'helper')] }));
    act(() => fake.event('peers.changed', { revision: 3, reader: true }));
    expect(rows()).toEqual([]);
    await answer(read(3, {}));
    expect(screen.getByText('No peer sessions')).toBeTruthy();
  });
});

describe('what it holds', () => {
  it('watches its session while in view and lets it go when the panel collapses; a hidden tool asks nothing at a raise', async () => {
    const { rerender } = await mount();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }]);
    await answer(read(1));
    rerender(S, false);
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }]);
    act(() => fake.event('peers.changed', { revision: 2, reader: false }));
    await settle();
    expect(fake.pending('peers.list')).toBe(0);
    rerender(S, true);
    await settle();
    expect(fake.invoked('peers.watch')).toHaveLength(3);
    expect(fake.pending('peers.list')).toBe(1);
  });

  it('a pinned tab that follows another session watches that one, with its fold reset', async () => {
    const { rerender } = await mount();
    await answer(read(1, { spawned: [peer(SUB, 'old', { state: 'ended' })] }));
    fireEvent.click(screen.getByRole('button', { name: 'Ended · 1' }));
    rerender(T);
    await settle();
    expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }, { on: true, appSessionId: T }]);
    await answer(read(1, { spawned: [peer(SUB, 'old', { state: 'ended' })] }));
    expect(screen.getByRole('button', { name: 'Ended · 1' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('says the shown session’s turn end, as its digest goes from busy to settled, while in view; an append inside the turn says nothing', async () => {
    useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'idle', lastTurnEndedAt: T0 })]]) });
    const { rerender } = await mount();
    expect(fake.invoked('peers.touch')).toEqual([]);
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'working', lastTurnEndedAt: T0 })]]) }));
    // a terminal session's index takes its last transcript record's time as `lastTurnEndedAt`: a prompt or a tool's
    // result inside the turn moves it, and is no turn's end
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'working', lastTurnEndedAt: '2026-12-04T10:00:30.000Z' })]]) }));
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'waiting', lastTurnEndedAt: '2026-12-04T10:00:40.000Z' })]]) }));
    expect(fake.invoked('peers.touch')).toEqual([]);
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'idle', lastTurnEndedAt: '2026-12-04T10:01:00.000Z' })]]) }));
    expect(fake.invoked('peers.touch')).toEqual([{ appSessionId: S }]);
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'idle', lastTurnEndedAt: '2026-12-04T10:01:10.000Z' })]]) }));
    expect(fake.invoked('peers.touch')).toHaveLength(1);
    rerender(S, false);
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'working' })]]) }));
    act(() => useSessions.setState({ digests: new Map([[S, digest(S, { phase: 'idle' })]]) }));
    expect(fake.invoked('peers.touch')).toHaveLength(1);
  });

  it('lets its watch go while the window is hidden, and asks again once it is shown', async () => {
    await mount();
    await answer(read(1));
    try {
      act(() => setDocumentHidden(true));
      expect(fake.invoked('peers.watch')).toEqual([{ on: true, appSessionId: S }, { on: false, appSessionId: S }]);
      act(() => fake.event('peers.changed', { revision: 2, reader: false }));
      await settle();
      expect(fake.pending('peers.list')).toBe(0);
    } finally {
      act(() => setDocumentHidden(false));
    }
    await settle();
    expect(fake.invoked('peers.watch')).toHaveLength(3);
    expect(fake.pending('peers.list')).toBe(1);
  });
});
