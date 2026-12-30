// The Peers tool's drill-in (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7, §8; M3's "the rest"): a row
// opens its peer's conversation in the panel, mounted only while the tool is in view and published as shown; one line
// with Go to tab while a tab of it is open; closed, its transcript unmounted, once the window's answers no longer hold
// it; a draft that survives Back; and the lines of the messages not in its conversation yet or not sent (RW6), whose Send again goes back through the boundary where the route changed. The
// conversation itself is a stand-in (`TranscriptSlot`'s mounts are TranscriptSlot.test.tsx's); the store is the product
// singleton over a fake client, which is also the window's bridge for what the input sends.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { tabId } from '@shared/ipc/schema/layout';
import type { Peer, PeersRead } from '@shared/peers/model';
import { addressOf } from '@shared/machine/address';
import { digest, record, remoteRow } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { panelHost } from '../../panel/host';
import type { PanelToolContext } from '../../panel/tool';
import { useCommentCard } from '../../side/card/store';
import { followIntents } from '../../stores/intents';
import { applyLaneAState, resetLaneAStore } from '../../stores/lane-a';
import { useLayout } from '../../stores/layout';
import { activeTab } from '../../stores/layout-model';
import { useSessions } from '../../stores/sessions';
import { resetShellStores } from '../../test-support/shell-stores';
import { PEERS_COPY } from './copy';
import { useOpenPeers } from './open-peers';
import { peersTool, type PeersHandle } from './PeersTool';
import { connectPeers } from './store';

vi.mock('../../transcript', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../transcript')>();
  return { ...actual, TranscriptSlot: ({ appSessionId, mount }: { appSessionId: string; mount?: string }) => <div data-testid="peer-transcript" data-session={appSessionId} data-mount={mount} /> };
});

const S = at('app-s' as AppSessionId);
const H = at('app-helper' as AppSessionId);
const SUB = at('app-sub' as AppSessionId);
const terminal = { kind: 'terminal', pid: 4242 } as const;
const peer = (target: AppSessionId, alias: string, over: Partial<Peer> = {}): Peer => ({
  target, machine: TEST_MACHINE, alias, worksOn: '', state: 'working', released: false, thread: true, local: true, sameMachine: true, firstJoined: null, spawned: 0, ...over,
});
const read = (revision: number, spawned: Peer[] = []): PeersRead => ({ ok: true, revision, readAt: 'now', spawner: null, spawned });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** A message to the helper that main says did not go. */
const notSent = async () => {
  act(() => fake.intents.add({ id: '00000000-0000-4000-8000-000000000001', to: H, stands: 'not-sent', why: 'Not sent: the bridge went', text: 'carry on' }));
  await settle(); // its line stands
};
const chat = (session: AppSessionId) => tabId({ kind: 'session', appSessionId: session });

let fake: FakeClient;
let off: () => void;
const handles: PeersHandle[] = [];

beforeEach(() => {
  resetShellStores();
  resetLaneAStore();
  fake = fakeClient({ 'peers.watch': undefined, 'peers.touch': undefined, 'laneA.send': { key: null, state: 'entered', uuid: '11111111-1111-4111-8111-111111111111' }, 'session.acquire': { status: 'ready', appSessionId: 'app-helper', launched: true, joined: false } });
  const offPeers = connectPeers(fake.client);
  const offIntents = followIntents(fake.client);
  off = () => (offPeers(), offIntents());
  window.maws = fake.client as unknown as PreloadBridge;
  useOpenPeers.setState({ open: new Map() });
  // helper: a terminal's session its bridge drives
  useSessions.setState({ records: new Map([[H, record(H, { holder: terminal })]]), engine: new Map(), digests: new Map(), listed: new Map() });
  applyLaneAState(H, laneAState(H));
});
afterEach(() => {
  cleanup();
  handles.splice(0).forEach((handle) => handle.dispose());
  off();
  delete (window as { maws?: PreloadBridge }).maws;
});

function Mounted({ state, visible }: { state: PeersHandle; visible: boolean }) {
  const ctx: PanelToolContext = {
    appSessionId: S, session: null, status: null, pinned: false, visible, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool,
    editorHost: { surface: 'panel', tabId: 'peers:test' },
  };
  const Body = peersTool.render;
  return <Body state={state} ctx={ctx} />;
}

async function mount(first: PeersRead = read(1, [peer(H, 'helper')])) {
  const handle = peersTool.createState({ appSessionId: S, session: null, instanceId: 'peers:test', params: {} });
  handles.push(handle);
  const view = render(<Mounted state={handle} visible />);
  await settle();
  await act(() => fake.reply('peers.list', first));
  return { handle, show: (visible: boolean) => view.rerender(<Mounted state={handle} visible={visible} />) };
}
const open = (target: AppSessionId) => fireEvent.click(document.querySelector(`[data-peer-row="${target}"] [data-part="open"]`)!);
const conversation = () => screen.queryByTestId('peer-transcript');

describe('the drill-in', () => {
  it('opens a row’s conversation in the panel, live, published as shown; Back returns to the list', async () => {
    await mount();
    open(H);
    expect(document.querySelector('[data-view="peer"]')?.getAttribute('data-peer')).toBe(H);
    expect(screen.getByRole('heading', { name: 'helper' })).toBeTruthy();
    expect(conversation()?.dataset).toMatchObject({ session: H, mount: 'peer-live' });
    expect(useCommentCard.getState().shownPeers.has(H)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.back }));
    expect(document.querySelector('[data-view="list"]')).toBeTruthy();
    expect(useCommentCard.getState().shownPeers.has(H)).toBe(false);
  });

  it('mounts a stopped thread read only, says its tab hands it over to MAWS, and gives an input that wakes it (M4)', async () => {
    useSessions.setState({ records: new Map([[H, record(H, { holder: { kind: 'none' } })]]) });
    applyLaneAState(H, laneAState(H, { bridge: 'none' }));
    await mount(read(1, [peer(H, 'helper', { state: 'stopped' })]));
    open(H);
    expect(conversation()?.dataset.mount).toBe('peer-read-only');
    expect(screen.getByText(PEERS_COPY.tabRestarts)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: PEERS_COPY.inputToWake('helper') })).toBeTruthy();
    expect(document.querySelector('[data-part="input-place"]')).toBeNull();
  });

  it.each(['stopped', 'ended-unexplained'])('wakes a terminal on another machine through the same intent as its tab, asking before resume (%s)', async (code) => {
    const target = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    const row = remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A' });
    useSessions.setState({ listed: new Map([[target, { ...row, appId: target }]]), listedMachines: new Set([OTHER_MACHINE]) });
    const atRest = laneAState(target, { engineSessionId: 'eng-r', bridge: 'none', launch: null, ops: [], controls: {}, reason: 'the session is not running' });
    applyLaneAState(target, atRest);
    off();
    fake = fakeClient({ 'peers.watch': undefined, 'peers.touch': undefined });
    const [offPeers, offIntents] = [connectPeers(fake.client), followIntents(fake.client)];
    off = () => (offPeers(), offIntents());
    window.maws = fake.client as unknown as PreloadBridge;
    await mount(read(1, [peer(target, 'helper', { local: false, sameMachine: false, machine: OTHER_MACHINE, state: 'stopped' })]));
    open(target);
    expect(screen.queryByRole('textbox')).toBeNull();
    act(() => applyLaneAState(target, { ...atRest, wake: true }));
    const field = screen.getByRole('textbox', { name: PEERS_COPY.inputToWake('helper') }) as HTMLTextAreaElement;
    expect(screen.queryByText(PEERS_COPY.tabRestarts)).toBeNull();
    fireEvent.change(field, { target: { value: 'carry on' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    const [first] = fake.invoked('intent.send') as { id: string }[];
    expect(first).toMatchObject({ press: 1, name: 'laneA.send', input: { text: 'carry on' } });
    expect(first).not.toHaveProperty('resume');
    await act(() => fake.reply('laneA.send', { key: null, state: 'refused', reason: 'the session has ended on mini', code }));
    await settle();
    expect(field.value).toBe('');
    expect(fake.invoked('intent.close')).toEqual([]);
    // The fake records a delivery’s reason but not its code; this is main's update.
    act(() => fake.intents.set(first!.id, { code }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume & send' }));
    await settle();
    expect(fake.invoked('intent.send')).toMatchObject([{ id: first!.id }, { id: first!.id, press: 2, resume: true, name: 'laneA.send', input: { text: 'carry on' } }]);
    expect([...fake.invoked('peers.wake'), ...fake.invoked('session.acquire')]).toEqual([]);
    await act(() => fake.reply('laneA.send', { key: null, state: 'entered', uuid: '11111111-1111-4111-8111-111111111111' }));
  });

  it('draws no conversation while a tab of the peer is open, one line with Go to tab', async () => {
    await mount();
    open(H);
    act(() => useLayout.getState().goTo(S));
    // a guest in S's space, in either place (session tabs, 2026-12-22, Binding 4)
    act(() => useLayout.getState().openSession(H, { here: true }));
    act(() => useLayout.getState().activateTab(chat(S)));
    expect(conversation()).toBeNull();
    expect(screen.getByText(PEERS_COPY.openInItsTab)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.goToTab }));
    expect([useLayout.getState().shown, activeTab(useLayout.getState().main)?.id]).toEqual([S, chat(H)]);
    act(() => void useLayout.getState().moveTo(chat(H), { place: 'side' }));
    expect(conversation()).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(useCommentCard.getState().shownPeers.has(H)).toBe(false);
  });

  it('unmounts the transcript when the tool leaves view, and mounts it again when shown', async () => {
    const { show } = await mount();
    open(H);
    show(false);
    expect(conversation()).toBeNull();
    expect(useCommentCard.getState().shownPeers.has(H)).toBe(false);
    show(true);
    await settle();
    expect(conversation()).toBeTruthy();
  });

  it('closes, its transcript unmounted, once a withdrawn share leaves the peer out of the window’s answers', async () => {
    await mount();
    open(H);
    expect(conversation()).toBeTruthy();
    await act(async () => fake.event('peers.changed', { revision: 2, reader: true }));
    expect(conversation()).toBeNull(); // nothing of it is drawn while no answer holds it
    await act(() => fake.reply('peers.list', read(2, [])));
    expect(document.querySelector('[data-view="peer"]')).toBeNull();
  });

  // the review's finding 4: a reader raise drops the root's answer and the level's; the root's comes back first
  it('waits for a nested peer’s own level after a reader raise, though the root’s answer lands first without it', async () => {
    await mount(read(1, [peer(H, 'helper', { spawned: 1 })]));
    fireEvent.click(document.querySelector(`[data-peer-row="${H}"] [data-part="under"]`)!);
    await settle();
    await act(() => fake.reply('peers.list', read(1, [peer(SUB, 'sub')])));
    open(SUB);
    await settle();
    await act(async () => fake.event('peers.changed', { revision: 2, reader: true }));
    await settle();
    const asked = (fake.invoked('peers.list') as { appSessionId: AppSessionId }[]).slice(-fake.pending('peers.list'));
    expect(asked.map((input) => input.appSessionId).sort()).toEqual([S, H].sort());
    await act(() => fake.reply('peers.list', read(2, [peer(H, 'helper', { spawned: 1 })]), asked.findIndex((input) => input.appSessionId === S)));
    expect(document.querySelector('[data-view="peer"]')?.getAttribute('aria-busy')).toBe('true'); // still waiting on sub's level
    await act(() => fake.reply('peers.list', read(2, [peer(SUB, 'sub')])));
    expect(screen.getByRole('heading', { name: 'sub' })).toBeTruthy();
  });

  // the closing review's scalpel-1#3: the path from the shown session is the proof, not the last answer alone
  it('closes a nested peer once the shown session’s answer no longer holds the peer whose level held it', async () => {
    await mount(read(1, [peer(H, 'helper', { spawned: 1 })]));
    fireEvent.click(document.querySelector(`[data-peer-row="${H}"] [data-part="under"]`)!);
    await settle();
    await act(() => fake.reply('peers.list', read(1, [peer(SUB, 'sub')])));
    open(SUB);
    await settle();
    await act(async () => fake.event('peers.changed', { revision: 2, reader: false }));
    await settle();
    const asked = (fake.invoked('peers.list') as { appSessionId: AppSessionId }[]).slice(-fake.pending('peers.list'));
    expect(asked.map((input) => input.appSessionId).sort()).toEqual([S, H].sort());
    await act(() => fake.reply('peers.list', read(2, [peer(SUB, 'sub')]), asked.findIndex((input) => input.appSessionId === H)));
    expect(screen.getByRole('heading', { name: 'sub' })).toBeTruthy(); // H's own answer still lists it
    await act(() => fake.reply('peers.list', read(2, [])));
    expect(document.querySelector('[data-view="peer"]')).toBeNull();
    expect(conversation()).toBeNull();
  });

  it('keeps the draft typed to a peer across Back', async () => {
    await mount();
    open(H);
    fireEvent.change(screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }), { target: { value: 'half a thought' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.back }));
    open(H);
    expect((screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }) as HTMLTextAreaElement).value).toBe('half a thought');
  });
});

// the closing review's scalpel-1#5 (§3): a draft typed to a peer is discarded with it once an answer confirms its
// removal; Back and a failed read keep it
describe('a withdrawn peer’s input', () => {
  const field = () => screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }) as HTMLTextAreaElement;
  const withdraw = async (revision: number) => {
    await act(async () => fake.event('peers.changed', { revision, reader: true }));
    await act(() => fake.reply('peers.list', read(revision, [])));
  };
  const regrant = async (revision: number) => {
    await act(async () => fake.event('peers.changed', { revision, reader: true }));
    await act(() => fake.reply('peers.list', read(revision, [peer(H, 'helper')])));
  };

  it('discards the draft of a peer withdrawn while the list is shown', async () => {
    await mount();
    open(H);
    fireEvent.change(field(), { target: { value: 'half a thought' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.back }));
    await withdraw(2);
    await regrant(3);
    open(H);
    expect(field().value).toBe('');
  });

  it('keeps the draft through a read that failed', async () => {
    await mount();
    open(H);
    fireEvent.change(field(), { target: { value: 'half a thought' } });
    await act(async () => fake.event('peers.changed', { revision: 2, reader: true }));
    await act(() => fake.reply('peers.list', { ok: false, revision: 2, why: 'failed', detail: 'no listing' }));
    await act(async () => fake.event('peers.changed', { revision: 3, reader: false }));
    await act(() => fake.reply('peers.list', read(3, [peer(H, 'helper')])));
    expect(field().value).toBe('half a thought');
  });

  it('draws nothing of a send that settles after the peer was withdrawn', async () => {
    const slow = fakeClient({ 'session.acquire': { status: 'ready', appSessionId: 'app-helper', launched: true, joined: false } }); // laneA.send waits
    window.maws = slow.client as unknown as PreloadBridge;
    await mount();
    open(H);
    fireEvent.change(field(), { target: { value: 'once' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    await withdraw(2);
    await act(() => slow.fail('laneA.send', 'the bridge refused it'));
    await settle();
    await regrant(3);
    open(H);
    expect(document.querySelector('[data-part="send-line"]')).toBeNull();
    expect(field().value).toBe('');
  });
});

describe('the input', () => {
  // the review's finding 5: the flight is the tool's, kept by peer as the draft is, not the input's, which Back unmounts
  it('sends nothing more to a peer while a send to it is in flight, across Back and reopen', async () => {
    const slow = fakeClient({ 'session.acquire': { status: 'ready', appSessionId: 'app-helper', launched: true, joined: false } }); // laneA.send waits
    window.maws = slow.client as unknown as PreloadBridge;
    await mount();
    open(H);
    fireEvent.change(screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }), { target: { value: 'once' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    expect(slow.pending('laneA.send')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.back }));
    open(H);
    fireEvent.change(screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }), { target: { value: 'twice' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    expect(slow.invoked('laneA.send')).toHaveLength(1);
    await act(() => slow.reply('laneA.send', { key: null, state: 'entered', uuid: '11111111-1111-4111-8111-111111111111' }));
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    expect(slow.invoked('laneA.send')).toEqual([{ appSessionId: 'app-helper', text: 'once' }, { appSessionId: 'app-helper', text: 'twice' }]);
  });

  // §8's table (the controller's item 9), RW6: a message that did not go keeps its words in its line, and Edit gives them back
  it('gives the words of a message that did not go back to the input on Edit, before what was typed since', async () => {
    await mount();
    open(H);
    await notSent();
    const field = () => screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }) as HTMLTextAreaElement;
    expect(field().value).toBe('');
    fireEvent.change(field(), { target: { value: 'my own words' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await settle();
    expect(field().value).toBe('carry on\nmy own words');
    expect(screen.queryByText('Not sent: the bridge went')).toBeNull();
  });

  // the fix check's B: what a send came to is the tool's, so the drill-in reopened while it was out draws it
  it('shows a refusal that settles after Back and reopen, with its text back in the empty input', async () => {
    const slow = fakeClient({ 'session.acquire': { status: 'ready', appSessionId: 'app-helper', launched: true, joined: false } }); // laneA.send waits
    window.maws = slow.client as unknown as PreloadBridge;
    await mount();
    open(H);
    fireEvent.change(screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }), { target: { value: 'once' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.back }));
    open(H);
    await act(() => slow.fail('laneA.send', 'the bridge refused it'));
    await settle();
    expect(document.querySelector('[data-part="send-line"]')?.textContent).toContain('the bridge refused it');
    expect((screen.getByRole('textbox', { name: PEERS_COPY.input('helper') }) as HTMLTextAreaElement).value).toBe('once');
  });

  it('says a message did not go, with its words; its Send again goes by the route as it is then, and starts no engine', async () => {
    await mount();
    open(H);
    await notSent();
    expect(screen.getByText('Not sent: the bridge went')).toBeTruthy();
    // the peer stopped meanwhile: its bridge gone, its record holding no process
    act(() => {
      applyLaneAState(H, laneAState(H, { bridge: 'none' }));
      useSessions.setState({ records: new Map([[H, record(H, { holder: { kind: 'none' } })]]) });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    await settle();
    expect(fake.calls.filter((call) => /invoke (session\.(acquire|start|send|launch|takeOver)|laneA\.send)$/.test(call))).toEqual([]);
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: 'app-helper', session: `eng-${H}`, text: 'carry on' }]); // M4: by the wake
  });

  // the defect: the line lets its words go, and the send that was to take them never starts
  it('keeps a message in its line while another to the peer is on its way by the same route', async () => {
    fake = fakeClient({ 'peers.watch': undefined, 'peers.touch': undefined }); // peers.wake waits
    off();
    const [offPeers, offIntents] = [connectPeers(fake.client), followIntents(fake.client)];
    off = () => (offPeers(), offIntents());
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => {
      applyLaneAState(H, laneAState(H, { bridge: 'none' }));
      useSessions.setState({ records: new Map([[H, record(H, { holder: { kind: 'none' } })]]) });
    });
    await mount(read(1, [peer(H, 'helper', { state: 'stopped' })]));
    open(H);
    await notSent();
    fireEvent.change(screen.getByRole('textbox', { name: PEERS_COPY.inputToWake('helper') }), { target: { value: 'first' } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    await settle();
    expect(fake.invoked('peers.wake')).toHaveLength(1);
    expect(screen.getByText('Not sent: the bridge went')).toBeTruthy();
  });
});

// M4: a stopped thread of this Mac, woken from the panel (§8's states, §9's receipt; acceptance 8's last sentence, 16)
describe('the wake', () => {
  const RECORDED = { outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' };
  const field = () => screen.getByRole('textbox', { name: PEERS_COPY.inputToWake('helper') }) as HTMLTextAreaElement;
  const recordedLine = () => document.querySelector('[data-part="recorded-line"]');
  const sendLine = () => document.querySelector('[data-part="send-line"]');
  async function stoppedPeer() {
    useSessions.setState({ records: new Map([[H, record(H, { holder: { kind: 'none' } })]]) });
    applyLaneAState(H, laneAState(H, { bridge: 'none' }));
    await mount(read(1, [peer(H, 'helper', { state: 'stopped' })]));
    open(H);
  }
  async function type(text: string) {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.send }));
    await settle();
  }

  it('wakes it with what is typed, and shows the message as recorded until the message itself is in its conversation, whatever else wakes it', async () => {
    await stoppedPeer();
    await type('are you there?');
    expect(fake.invoked('peers.wake')).toEqual([{ appSessionId: 'app-helper', session: `eng-${H}`, text: 'are you there?' }]);
    await act(() => fake.reply('peers.wake', RECORDED));
    await settle();
    expect(recordedLine()?.textContent).toContain('are you there?');
    expect(recordedLine()?.textContent).toContain(PEERS_COPY.recorded);
    expect(field().value).toBe('');
    expect(fake.invoked('peers.receipt')).toEqual([{ appSessionId: 'app-helper', id: 'ebd5fd84' }]);
    await act(() => fake.reply('peers.receipt', { seen: false }));
    // another message wakes it: it runs and its digest moves, while this message is still only recorded
    act(() => useSessions.setState({ digests: new Map([[H, digest(H, { phase: 'working', revision: 2 })]]) }));
    await settle();
    expect(fake.invoked('peers.receipt')).toHaveLength(2);
    await act(() => fake.reply('peers.receipt', { seen: false }));
    expect(recordedLine()).toBeTruthy();
    act(() => useSessions.setState({ digests: new Map([[H, digest(H, { phase: 'idle', revision: 3 })]]) }));
    await settle();
    await act(() => fake.reply('peers.receipt', { seen: true }));
    await settle();
    expect(recordedLine()).toBeNull();
    expect(fake.invoked('peers.receipt').every((input) => (input as { id: string }).id === 'ebd5fd84')).toBe(true); // only its own id settles it
  });

  // the closing review's scalpel-4#5: a retired seat stays listed as Ended; its input goes, what is unresolved stays
  it('keeps a recorded message, its receipt asked and its Dismiss, once the peer ends, with no input', async () => {
    await stoppedPeer();
    await type('are you there?');
    await act(() => fake.reply('peers.wake', RECORDED));
    await settle();
    await act(() => fake.reply('peers.receipt', { seen: false }));
    await act(async () => fake.event('peers.changed', { revision: 2, reader: false }));
    await act(() => fake.reply('peers.list', read(2, [peer(H, 'helper', { state: 'ended' })])));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(recordedLine()?.textContent).toContain('are you there?');
    act(() => useSessions.setState({ digests: new Map([[H, digest(H, { phase: 'idle', revision: 4 })]]) }));
    await settle();
    expect(fake.invoked('peers.receipt')).toHaveLength(2);
    await act(() => fake.reply('peers.receipt', { seen: false }));
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.dismiss }));
    expect(recordedLine()).toBeNull();
    expect(document.querySelector('[data-part="peer-input"]')).toBeNull(); // nothing left to say: no input's place
  });

  // the fix check of scalpel-4#5: an ended peer keeps what is unresolved and its Dismiss, with no Send again of either kind
  it('offers no Send again once the peer ends, keeping the lines and their Dismiss', async () => {
    await stoppedPeer();
    await type('are you there?');
    await act(() => fake.reply('peers.wake', { outcome: 'unknown', words: 'sminos did not answer in time; the message may already be recorded.', id: null }));
    await settle();
    await notSent();
    expect(screen.getAllByRole('button', { name: PEERS_COPY.sendAgain })).toHaveLength(2);
    await act(async () => fake.event('peers.changed', { revision: 2, reader: false }));
    await act(() => fake.reply('peers.list', read(2, [peer(H, 'helper', { state: 'ended' })])));
    expect(screen.queryByRole('button', { name: PEERS_COPY.sendAgain })).toBeNull();
    expect(sendLine()?.textContent).toContain(PEERS_COPY.mayBeOnItsWay);
    expect(screen.getByText('Not sent: the bridge went')).toBeTruthy();
    expect(screen.getByRole('button', { name: PEERS_COPY.discard })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy(); // no input to edit them in
  });

  it('shows a held message with sminos’s reason, never as sent', async () => {
    await stoppedPeer();
    await type('are you there?');
    await act(() => fake.reply('peers.wake', { outcome: 'held', words: 'MAWS stopped the session to save memory; it gets this once MAWS runs it again', id: '9e8d7c6b' }));
    await settle();
    expect(sendLine()?.textContent).toContain(PEERS_COPY.held);
    expect(sendLine()?.textContent).toContain('MAWS stopped the session to save memory');
    expect(recordedLine()).toBeNull();
  });

  it('shows sminos’s refusal in its words and puts the text back, and a wake whose fate is unknown sends nothing again until Send again', async () => {
    await stoppedPeer();
    await type('are you there?');
    await act(() => fake.reply('peers.wake', { outcome: 'refused', words: 'no send: session 6d000000 does not fill seat work/helper, which holds 6d000000; nothing was recorded', id: null }));
    await settle();
    expect(sendLine()?.textContent).toContain('no send: session 6d000000 does not fill seat work/helper');
    expect(field().value).toBe('are you there?');
    await type('are you there?');
    await act(() => fake.reply('peers.wake', { outcome: 'unknown', words: 'sminos did not answer in time; the message may already be recorded.', id: null }));
    await settle();
    expect(sendLine()?.textContent).toContain(PEERS_COPY.mayBeOnItsWay);
    expect(screen.getByRole('button', { name: PEERS_COPY.discard })).toBeTruthy();
    await settle();
    expect(fake.invoked('peers.wake')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: PEERS_COPY.sendAgain }));
    await settle();
    expect(fake.invoked('peers.wake')).toHaveLength(3);
  });
});
