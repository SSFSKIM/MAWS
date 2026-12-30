// E7 (M2): the rows of messages between sessions and agents and of a listing, and the Reply composer under them (E7
// execution document, Design §4): real rows from the model, a spy `replyToPeer`, a hand-held `peerReplies` source. UX
// wave U3 (O-12); Tool rows (spec 2026-12-23, binding 4): a message is whom it went to or came from, and its words, cut
// to two lines by the stylesheet, with a control that opens the rest where there is more.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { OrgMember } from '@shared/ipc/schema/org'; // P5 O15 M2b
import { bareOf } from '@shared/machine/address';
import { digest, record, remoteRow, status } from '../../../../../../test/support/builders';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { fateLookupOf } from '../../model/fates';
import { peerRelayKey, useRelays } from '../../../tools/agents/relay-store';
import { rowsOf, withAllExpanded } from '../../model/derive';
import { applyEvents, createState } from '../../model/reduce';
import type { Row } from '../../model/rows';
import { builder, task, tool, uuid } from '../../model/test-events';
import { Disclosures, type PeerReply, type PeerReplies, type TranscriptActions } from '../context';
import { renderRow, spyActions } from './test-support';
import { accessibleDescription } from '../../../test-support/accessible-text'; // ticket 815

const A = at('A' as AppSessionId); // the page's; main (the fake bridge) is asked and answers with bareOf(A)
const B = 'uds:/tmp/cc-socks/1.sock';
type Message = Extract<Row, { kind: 'agent_message' }>;

const derived = (build: (b: ReturnType<typeof builder>) => void) => {
  const b = builder();
  build(b);
  return rowsOf(withAllExpanded(applyEvents(createState(null, null), b.events)));
};
const inbound = (text = 'hello from B', from = B) =>
  derived((b) => {
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    b.emit('peer.message', { messageUuid: uuid('p1'), from, fromSession: null, fromName: 'repo-b', fromMode: null, fromPlugin: null, hopChain: [], text, midTurn: false, lineage: 'peer', replyable: true });
  }).find((row): row is Message => row.kind === 'agent_message')!;

// A peerReplies source the test moves by hand, keyed by address.
function replies() {
  const map = new Map<string, PeerReply>();
  const listeners = new Set<() => void>();
  const source: PeerReplies = {
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    get: (_appSessionId, address) => map.get(address),
    dismiss: vi.fn((_appSessionId, address: string) => {
      map.delete(address);
      listeners.forEach((l) => l());
    }),
  };
  const put = (address: string, reply: PeerReply) =>
    act(() => {
      map.set(address, reply);
      listeners.forEach((l) => l());
    });
  return { source, put };
}

// A message's row by its parts: its direction, whom it names, its words as drawn
const drawn = (root: ParentNode) => ({ gutter: root.querySelector<HTMLElement>('[data-gutter]')?.dataset.gutter, who: root.querySelector('.transcript-peer-who')?.textContent, body: root.querySelector('.transcript-peer-body')?.textContent });
const opens = () => screen.queryByRole('button', { name: 'Show the whole message' });
const LONG = 'first line\nsecond line\nthird line'; // more than the two lines a closed row shows

const live = () => useSessions.setState({ engine: new Map([[A, status(A)]]), records: new Map([[A, record(A, { title: { text: 'Session A', source: 'user' } })]]) });

beforeEach(() => useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() }));
afterEach(cleanup);

describe('remote SpawnThread', () => {
  it('links a start to its exact listed terminal, not a copy of it on another machine, and loses the link with the listing', () => {
    const id = '9c01d2e3-0000-4000-8000-000000000001';
    const target = `${OTHER_MACHINE}/${id}` as AppSessionId;
    const copy = at(id as AppSessionId);
    const answer = `Started thread fixer (session 9c01d2e3 on studio): a persistent background Claude session with its own permissions. Address: @acme/9c01d2e3 — reach it with MessageAgent.\n[sminos: started ${target}]`;
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('t1', 'SpawnThread', { prompt: 'Inspect the import', host: 'studio' });
      b.result('t1', answer);
    }).find((row) => row.kind === 'agent_message')!;
    const open = vi.fn();
    const wrong = { ...remoteRow(TEST_MACHINE, id, { lane: 'A', title: 'The other session' }), appId: copy };
    const right = { ...remoteRow(OTHER_MACHINE, id, { lane: 'A', title: 'The actual thread' }), appId: target };
    useSessions.setState({ listed: new Map([[copy, wrong]]) });
    const { container } = renderRow(row, { storeKey: A, actions: { ...spyActions(), known: { open, newSessionOn: () => null } } });
    expect(container.textContent).not.toContain('The other session');
    expect(container.querySelector('.transcript-name-link')).toBeNull();
    act(() => useSessions.setState({ listed: new Map([[copy, wrong], [target, right]]) }));
    fireEvent.click(screen.getByRole('button', { name: 'The actual thread' }));
    expect(open).toHaveBeenCalledExactlyOnceWith(target);
    act(() => useSessions.setState({ listed: new Map() }));
    expect(container.querySelector('.transcript-name-link')).toBeNull();
  });
});

describe('a message from another session', () => {
  it('reads whom it is from and what it says, its direction in words for a screen reader; Reply opens the composer, which sends through replyToPeer', async () => {
    live();
    const { source } = replies();
    const actions: TranscriptActions = { ...spyActions(), peerReplies: source };
    const { container } = renderRow(inbound(), { storeKey: A, actions });
    expect(drawn(container)).toEqual({ gutter: 'in', who: 'repo-b', body: 'hello from B' });
    expect(container.querySelector('.transcript-peer-line-of > .sr-only')?.textContent).toBe('Message from ');
    expect(container.textContent).not.toContain('@'); // no address and no mark of one
    expect(container.querySelector('[data-touch-fact]')).toBeNull(); // a bare address is no fact (the owner's ruling on board ticket 815)
    expect(container.querySelector<HTMLElement>('.transcript-peer')?.dataset.address).toBe(B); // what the agents probe reads
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    // T76: no label over the box; the label's words are the box's name, the session it goes through in its placeholder
    const box = screen.getByRole('textbox', { name: 'Reply via Session A' });
    expect(box.getAttribute('placeholder')).toBe('Reply to repo-b, via Session A…');
    expect(container.querySelector('label')).toBeNull();
    fireEvent.change(box, { target: { value: '  on it  ' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(actions.replyToPeer).toHaveBeenCalledExactlyOnceWith(A, { address: B, name: 'repo-b', mode: 'reply' }, 'on it');
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  // P2-A (2026-10-09; the execution document §5.6): a reply on an exited session starts it (peer), then asks it once
  it('on an exited session the box stays open; Send starts the session first, then asks it once', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ engine: new Map([[A, status(A, { process: 'exited' } as never)]]), records: new Map([[A, record(A, { title: { text: 'Session A', source: 'user' } })]]) });
    const actions: TranscriptActions = { ...spyActions(), peerReplies: replies().source };
    renderRow(inbound(), { storeKey: A, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const box = screen.getByRole('textbox', { name: 'Reply via Session A' }) as HTMLTextAreaElement;
    expect(box.disabled).toBe(false);
    expect(fake.invoked('session.acquire')).toEqual([]);
    fireEvent.change(box, { target: { value: 'on it' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: bareOf(A), reason: 'peer' }]);
    expect(screen.getByText('Starting…')).toBeTruthy();
    expect(actions.replyToPeer).not.toHaveBeenCalled();
    await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: bareOf(A), launched: true, joined: false }));
    expect(actions.replyToPeer).toHaveBeenCalledExactlyOnceWith(A, { address: B, name: 'repo-b', mode: 'reply' }, 'on it');
    expect(box.value).toBe('');
    delete (window as { maws?: unknown }).maws;
  });

  it('a refused start says why and keeps the text; a session a terminal holds is closed with the holder named', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ engine: new Map(), records: new Map([[A, record(A, { title: { text: 'Session A', source: 'user' } })]]) });
    const actions: TranscriptActions = { ...spyActions(), peerReplies: replies().source };
    renderRow(inbound(), { storeKey: A, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'on it' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    await act(() => fake.reply('session.acquire', { status: 'missing_directory', appSessionId: bareOf(A), directory: '/gone' }));
    expect(screen.getByText('Directory not found: /gone')).toBeTruthy();
    expect(actions.replyToPeer).not.toHaveBeenCalled();
    expect(box.value).toBe('on it');
    act(() => useSessions.setState((s) => ({ records: new Map([[A, { ...s.records.get(A)!, holder: { kind: 'terminal', pid: 42 } }]]), digests: new Map([[A, digest(A, { availability: 'foreign_held' })]]) })));
    expect(box.disabled).toBe(true);
    expect(screen.getByText('Held by terminal · 42')).toBeTruthy();
    delete (window as { maws?: unknown }).maws;
  });

  // RW10 G7: the same later steps as the row of the session's own send says
  it('says what is known of the reply since, forward and back; one that did not arrive after all is failed, its text put back once', () => {
    live();
    const { setFates, attach, drop } = useTranscriptStore.getState();
    void attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) });
    const known = (...messages: [n: number, step: string, why?: string][]) =>
      act(() => setFates(A, fateLookupOf(messages.map(([n, step, why]) => ({ id: `m:${n}`, project: 'atlas', ref: `0c0f3f0e:${n}`, at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'repo-b', machine: 'mini', step, ...(why !== undefined && { why }) }] })))));
    const { source, put } = replies();
    renderRow(inbound('hello', '@repo-b'), { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const line = () => screen.getByRole('status').textContent;
    known([11, 'left']);
    put('@repo-b', { text: 'on it', state: { kind: 'recorded', step: 'kept', machine: 'mini', why: null, refs: [{ ref: '0c0f3f0e:12', project: 'atlas' }] } });
    expect(line()).toBe('Written here, on its way to mini');
    known([12, 'there']);
    expect(line()).toBe('Waiting on mini');
    known([12, 'held', 'cwd']);
    expect(line()).toBe('Held on mini: the session’s folder is gone');
    known([12, 'entered']);
    expect(line()).toBe('Sent');
    known([12, 'left']);
    expect(line()).toBe('On its way to mini');
    known([12, 'undelivered', 'read-only']);
    expect(line()).toBe('Reply failed: mini takes nothing from other machines');
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box.value).toBe('on it');
    fireEvent.change(box, { target: { value: '' } });
    known([12, 'undelivered', 'read-only'], [13, 'left']); // another message's step
    expect(box.value).toBe('');
    drop(A);
  });

  // RW10 G7: the machine refused it as it was sent, which only one who may know so is told from then on
  it('takes back a failure the listing takes back, with the text it put in the box for another try, and not one typed since', () => {
    live();
    const { setFates, attach, drop } = useTranscriptStore.getState();
    void attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) });
    const known = (step: string, why?: string) =>
      act(() => setFates(A, fateLookupOf([{ id: 'm:12', project: 'atlas', ref: '0c0f3f0e:12', at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'repo-b', step, ...(why !== undefined && { why, machine: 'mini' }) }] }])));
    const { source, put } = replies();
    renderRow(inbound('hello', '@repo-b'), { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const seen = () => [screen.getByRole('status').textContent, (screen.getByRole('textbox') as HTMLTextAreaElement).value];
    put('@repo-b', { text: 'on it', state: { kind: 'failed', message: 'mini takes nothing from other machines', refs: [{ ref: '0c0f3f0e:12', project: 'atlas' }] } });
    expect(seen()).toEqual(['Reply failed: mini takes nothing from other machines', 'on it']);
    known('left');
    expect(seen()).toEqual(['On its way', '']);
    known('undelivered', 'read-only');
    expect(seen()).toEqual(['Reply failed: mini takes nothing from other machines', 'on it']);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'on it, then' } });
    known('left');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('on it, then');
    act(() => drop(A));
  });

  // RW10 G7: MAWS started again has no relay in its store
  it('says of the last reply the conversation holds what is known of it, until the box is edited', async () => {
    live();
    const peerReplies: PeerReplies = { // as the agent tools give it, whose module takes the whole app with it
      subscribe: (listener) => useRelays.subscribe(listener),
      get: (id, address) => useRelays.getState().peers.get(peerRelayKey(id, address)),
      recall: (id, target, turns) => useRelays.getState().recall(id, { kind: 'peer', ...target }, turns),
      dismiss: (id, address) => useRelays.getState().dismiss(peerRelayKey(id, address)),
    };
    const { setFates, attach, drop } = useTranscriptStore.getState();
    const b = builder();
    b.turn('u1', 'Reply to the cross-session message from repo-b (@repo-b) with MessageAgent, to: "@repo-b", sending exactly this text, then continue what you were doing: on it');
    b.toolUse('m1', 'MessageAgent', { to: '@repo-b', message: 'on it' });
    b.result('m1', 'recorded 0c0f3f0e:12 in atlas\nrepo-b: recorded (on mini)');
    b.end(['u1']);
    await act(() => attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events) }));
    renderRow(inbound('hello', '@repo-b'), { storeKey: A, actions: { ...spyActions(), peerReplies } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByRole('status').textContent).toBe('Written here, on its way to mini');
    act(() => setFates(A, fateLookupOf([{ id: 'm:12', project: 'atlas', ref: '0c0f3f0e:12', at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'repo-b', step: 'there', machine: 'mini' }] }])));
    expect(screen.getByRole('status').textContent).toBe('Waiting on mini');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'and more' } });
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
    renderRow(inbound('hello', '@repo-b'), { storeKey: A, actions: { ...spyActions(), peerReplies } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.queryByRole('status')).toBeNull();
    act(() => drop(A));
  });

  it('walks the ask on the line: asked (and closed meanwhile), replying, replied; a failure puts the text back and an edit clears it', () => {
    live();
    const { source, put } = replies();
    renderRow(inbound(), { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    put(B, { text: 'on it', state: { kind: 'asked', sentAt: new Date().toISOString(), parentTurnOpenAtSend: false } });
    // the word cut (T79): the state and its time at rest; why it waits and how it went its tooltip and description
    const why = () => document.getElementById(screen.getByRole('status').getAttribute('aria-describedby') ?? '')?.textContent ?? null;
    expect(screen.getByRole('status').textContent).toBe('Sending · 0s');
    expect(why()).toBe('Asked Session A to reply');
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('Waiting for the last reply');
    put(B, { text: 'on it', state: { kind: 'asked', sentAt: new Date().toISOString(), parentTurnOpenAtSend: true } });
    expect(screen.getByRole('status').textContent).toBe('Sending · 0s');
    expect(why()).toBe('Asked Session A to reply · Session A sends it at its next tool boundary or when this turn ends');
    expect(within(screen.getByRole('status')).getByRole('timer').textContent).toBe('0s'); // scale-review C scalpel-5#2: the tick is not re-announced
    act(() => screen.getByRole('status').focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Asked Session A to reply · Session A sends it at its next tool boundary or when this turn ends');
    put(B, { text: 'on it', state: { kind: 'asked', sentAt: new Date(Date.now() - 40_000).toISOString(), parentTurnOpenAtSend: true } });
    expect(screen.getByRole('status').textContent).toMatch(/^Sending · \d+s$/);
    expect(why()).toBe('Asked Session A to reply · Session A is inside a long tool call; it sends it when that call returns or this turn ends');
    put(B, { text: 'on it', state: { kind: 'forwarded' } });
    expect(screen.getByRole('status').textContent).toBe('Sending');
    expect(why()).toBe('Session A is replying with SendMessage');
    expect(screen.queryByRole('timer')).toBeNull();
    put(B, { text: 'on it', state: { kind: 'sent' } });
    expect(screen.getByRole('status').textContent).toBe('Sent');
    expect(why()).toBe('Session A replied with SendMessage');
    put(B, { text: 'on it', state: { kind: 'sent', reworded: true } }); // E11 W-D
    expect(screen.getByRole('status').textContent).toBe('Sent, reworded');
    expect(why()).toBe('Session A replied with SendMessage, in its own words');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
    put(B, { text: 'on it', state: { kind: 'failed', message: 'the engine discarded it before starting it' } });
    expect(screen.getByRole('status').textContent).toBe('Reply failed: the engine discarded it before starting it'); // a failure keeps its words
    expect(why()).toBeNull();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('on it');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'on it again' } });
    expect(source.dismiss).toHaveBeenCalledWith(A, B);
    expect(screen.queryByRole('status')).toBeNull();
  });

  // RW10 G7: a reply that is only written on this machine is not said to be sent, and one that is held did not fail
  it.each([
    [{ kind: 'sent' }, 'Sent', 'Session A replied with MessageAgent'],
    [{ kind: 'recorded', step: 'kept', machine: 'mini', why: null }, 'Written here, on its way to mini', 'Session A called MessageAgent · not known yet whether it arrives'],
    [{ kind: 'recorded', step: 'kept', machine: 'mini', why: null, reworded: true }, 'Written here, on its way to mini', 'Session A called MessageAgent, in its own words · not known yet whether it arrives'],
    [{ kind: 'recorded', step: 'left', machine: 'mini', why: null }, 'On its way to mini', 'Session A called MessageAgent · nothing known since; sent again, it may arrive twice'],
    [{ kind: 'recorded', step: 'handed', machine: 'mini', why: null }, 'Handed over', 'Session A replied with MessageAgent · not seen in its conversation yet'],
    [{ kind: 'recorded', step: 'held', machine: 'mini', why: 'the session’s folder is gone' }, 'Held on mini: the session’s folder is gone', 'Session A called MessageAgent'],
    [{ kind: 'recorded', step: 'unknown', machine: null, why: null }, 'Not known: it may have arrived; sent again, it may arrive twice', 'Session A called MessageAgent'],
  ] satisfies [PeerReply['state'], string, string][])('says of a reply to a session sminos listed how far it is known to have come: %j', (state, line, how) => {
    live();
    const { source, put } = replies();
    const row = inbound();
    row.peer = { ...row.peer!, replyTo: '@planner' };
    const { container } = renderRow(row, { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    put('@planner', { text: 'on it', state });
    expect(screen.getByRole('status').textContent).toBe(line);
    expect(accessibleDescription(screen.getByRole('status'))).toBe(how);
    expect(container.querySelector('[data-failed]')).toBeNull();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''); // not handed back for a second send
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'and one more' } });
    expect(source.dismiss).toHaveBeenCalledWith(A, '@planner');
  });

  // E11 W-D (tracker row E7 "paraphrased peer reply reads notSent"): the relay store keeps a failed reply's text, so a
  // composer mounted again (its row virtualised away and back) puts it back in the box
  it('puts a failed reply’s text back in the box when the composer mounts again', () => {
    live();
    const { source, put } = replies();
    put(B, { text: 'on it', state: { kind: 'failed', message: 'the engine discarded it before starting it' } });
    renderRow(inbound(), { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByRole('status').textContent).toBe('Reply failed: the engine discarded it before starting it');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('on it');
  });

  it('opens to the whole message, and offers no Reply when the sender cannot be reached', () => {
    const row = inbound(LONG);
    const { container } = renderRow({ ...row, peer: { ...row.peer!, replyTo: null } }, { storeKey: A });
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    const root = container.querySelector('.transcript-peer')!;
    expect(root.hasAttribute('data-open')).toBe(false); // the stylesheet cuts a closed one to two lines
    fireEvent.click(opens()!);
    expect(root.hasAttribute('data-open')).toBe(true);
    expect(drawn(container).body).toBe(LONG);
  });

  it('has no control where the two lines hold all of it', () => {
    const { container } = renderRow(inbound('just this'), { storeKey: A });
    expect(drawn(container).body).toBe('just this');
    expect(opens()).toBeNull();
  });

  it('draws a subagent’s message and a send to it alike, whom by its name, which opens it', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('ag1', 'Agent', { description: 'Survey notes', subagent_type: 'general-purpose', prompt: 'go' });
      b.emit('subagent.started', { taskId: task('a1'), toolUseId: tool('ag1'), description: 'Survey notes', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: 'go' });
      b.toolUse('s1', 'SendMessage', { to: 'a1', message: 'look again' });
      b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: 'found it' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    expect(rows.map((row) => row.direction)).toEqual(['to_child', 'from_child']);
    for (const [row, gutter, body] of [[rows[0]!, 'out', 'look again'], [rows[1]!, 'in', 'found it']] as const) {
      const { container, actions } = renderRow(row, { storeKey: A });
      expect(drawn(container)).toEqual({ gutter, who: 'Survey notes', body });
      fireEvent.click(screen.getByRole('button', { name: 'Survey notes' }));
      expect(actions.openSubagent).toHaveBeenCalledWith(expect.objectContaining({ name: 'Survey notes' }));
      cleanup();
    }
  });
});

describe('the message’s words', () => {

  it('draws its two lines without Markdown’s marks, what is code as code, and the opened message as it was written', () => {
    const text = `**Queued**: the \`edited.py\` half, see [the plan](/r/plan.md)\n\`\`\`\nrun --all\n\`\`\`\n${LONG}`;
    const { container } = renderRow(inbound(text), { storeKey: A });
    expect(drawn(container).body).toBe(`Queued: the edited.py half, see the plan\nrun --all\n${LONG}`);
    expect([...container.querySelectorAll('.transcript-peer-body code')].map((code) => code.textContent)).toEqual(['edited.py', 'run --all']);
    fireEvent.click(opens()!);
    expect(drawn(container).body).toBe(text);
  });

  it('offers the whole of one line longer than two lines of a narrow column hold, a Korean letter as wide as two', () => {
    for (const [text, offered] of [['a'.repeat(80), false], ['a'.repeat(81), true], ['가'.repeat(40), false], ['가'.repeat(41), true]] as const) {
      renderRow(inbound(text), { storeKey: A });
      expect(opens() !== null, `${text.length} of ${text[0]}`).toBe(offered);
      cleanup();
    }
  });

  it('leaves out the tags a sender’s tools put around them', () => {
    const { container } = renderRow(inbound('<system-note>\nThe index is stale.\n</system-note>'), { storeKey: A });
    expect(drawn(container).body).toBe('The index is stale.');
  });
});

// P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §J): the owners sminos's frame names for the
// sender, after its name, by the sidebar's rule (P5 Decision Log 111); a name the store doesn't hold is drawn as written.
describe('the owners of a message from another session', () => {
  const ME = 'mem-sam';
  const members = new Map<string, OrgMember>([
    { id: ME, email: 'sam@example.com', name: 'Sam' },
    { id: 'mem-ana', email: 'ana@example.com', name: 'Ana' },
  ].map((member) => [member.id, member]));
  const labelled = (owners: string) =>
    derived((b) => {
      b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
      const body = `[sminos chat hp 6d0000ff:1 from peer, owned by ${owners} → @you]\nhello from B`;
      b.emit('user.message', { messageUuid: uuid('p1'), content: `<cross-session-message from="${B}" from-name="repo-b">\n${body}\n</cross-session-message>`, isReplay: true, isSynthetic: true, origin: 'peer', bash: null });
      b.emit('peer.message', { messageUuid: uuid('p1'), from: B, fromSession: null, fromName: 'repo-b', fromMode: null, fromPlugin: null, hopChain: [], text: 'hello from B', midTurn: false, lineage: 'peer', replyable: true });
    }).find((row): row is Message => row.kind === 'agent_message')!;
  const owners = () => document.querySelector('[data-owners]');

  beforeEach(() => useSessions.setState({ member: ME, members }));
  afterEach(() => useSessions.setState({ member: null, members: new Map() }));

  it('draws nothing when you alone own the sender’s session, nor for a frame that names no owner', () => {
    renderRow(labelled('sam@example.com'), { storeKey: A });
    expect(screen.getByText('repo-b')).toBeTruthy();
    expect(owners()).toBeNull();
    cleanup();
    renderRow(inbound(), { storeKey: A });
    expect(owners()).toBeNull();
  });

  it('names you first when you share it, the member when you don’t own it, and a name the store doesn’t hold as written', () => {
    const { container } = renderRow(labelled('ana@example.com, sam@example.com'), { storeKey: A });
    expect(owners()?.textContent).toBe('you, Ana');
    expect(container.querySelector('.transcript-peer-who')!.nextElementSibling).toBe(owners()); // after the name
    expect(accessibleDescription(owners()!)).toBe('you <sam@example.com>, Ana <ana@example.com>'); // ticket 815: every owner with its email, in the label's tip
    cleanup();
    renderRow(labelled('ana@example.com'), { storeKey: A });
    expect(owners()?.textContent).toBe('Ana');
    cleanup();
    renderRow(labelled('zed@example.com, mem-ana'), { storeKey: A });
    expect(owners()?.textContent).toBe('zed@example.com, Ana');
    expect(accessibleDescription(owners()!)).toBe('zed@example.com, Ana <ana@example.com>');
  });
});

describe('a message sent to another session, and a subagent’s report', () => {
  it('says that it did not get there, and why under the line; one on its way says so; one that got there says nothing', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'SendMessage', { to: 'nobody', message: 'hi' });
      b.result('s1', '{}', { structured: { success: false, message: "No agent named 'nobody' is reachable." } });
      b.toolUse('s2', 'SendMessage', { to: 'peer-c', message: 'waiting' });
      b.toolUse('s3', 'SendMessage', { to: 'peer-d', message: 'hello' });
      b.result('s3', '{"success":true}', { structured: { success: true } });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(rows[0]!, { storeKey: A });
    expect(drawn(container)).toEqual({ gutter: 'out', who: 'nobody', body: 'hi' });
    const state = screen.getByText('not delivered');
    expect(state.closest<HTMLElement>('.transcript-fact')?.dataset.tone).toBe('bad');
    expect(container.querySelector('.transcript-peer-error')?.textContent).toBe("No agent named 'nobody' is reachable.");
    cleanup();
    renderRow(rows[1]!, { storeKey: A });
    expect(screen.getByText('sending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    cleanup();
    const sent = renderRow(rows[2]!, { storeKey: A });
    expect(sent.container.querySelector('.transcript-peer-state')).toBeNull();
  });

  it('to two sessions, one of them not reached: one row that names both, counts the one, and opened says who got it and why not', () => {
    const [row] = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'MessageAgent', { to: ['@planner', '@builder'], message: 'Freeze the table format.' });
      b.result('s1', 'planner: sent\nbuilder: not sent: its session has ended');
    }).filter((one): one is Message => one.kind === 'agent_message');
    const { container } = renderRow(row!, { storeKey: A });
    expect(drawn(container)).toEqual({ gutter: 'out', who: 'planner and builder', body: 'Freeze the table format.' });
    expect(screen.getByText('1 not delivered').closest<HTMLElement>('.transcript-fact')?.dataset.tone).toBe('bad');
    expect(accessibleDescription(screen.getByText('1 not delivered'))).toBe('its session has ended');
    expect(screen.queryByRole('list', { name: 'Who it is for' })).toBeNull();
    fireEvent.click(opens()!);
    const parties = within(screen.getByRole('list', { name: 'Who it is for' })).getAllByRole('listitem');
    expect(parties.map((party) => [party.dataset.delivery, party.textContent])).toEqual([['sent', '✓planner'], ['failed', '✕builderits session has ended']]);
  });

  // RW10 G7: a message to another machine is only written on this one, which is no failure
  it('to a session on another machine: says quietly that it is written here, and to several says each one’s own', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'MessageAgent', { to: '@planner', message: 'Freeze the table format.' });
      b.result('s1', 'recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)');
      b.toolUse('s2', 'MessageAgent', { to: ['@planner', '@builder'], message: 'Freeze the table format.' });
      b.result('s2', 'recorded 77d0e1b2:13 in acme\nplanner: recorded (on mini)\nbuilder: sent');
    }).filter((one): one is Message => one.kind === 'agent_message');
    renderRow(rows[0]!, { storeKey: A });
    const state = screen.getByText('written here, on its way to mini');
    expect(state.closest<HTMLElement>('.transcript-fact')?.dataset.tone).toBeUndefined();
    expect(accessibleDescription(state)).toBe('not known yet whether it arrives');
    expect(document.querySelector('.transcript-peer-error')).toBeNull();
    cleanup();
    renderRow(rows[1]!, { storeKey: A });
    expect(screen.getByText('1 only written here')).toBeTruthy();
    fireEvent.click(opens()!);
    const parties = within(screen.getByRole('list', { name: 'Who it is for' })).getAllByRole('listitem');
    expect(parties.map((party) => [party.dataset.delivery, party.textContent])).toEqual([['kept', 'plannerwritten here, on its way to mini; not known yet whether it arrives'], ['sent', '✓builder']]);
  });
});

describe('a message to several', () => {
  it('lists them while it is open, whether or not the closed line has anything to say of them', () => {
    const [row] = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'MessageAgent', { to: ['@planner', '@builder'], message: 'Freeze the table format.' });
      b.result('s1', 'planner: sent\nbuilder: sent');
    }).filter((one): one is Message => one.kind === 'agent_message');
    renderRow(row!, { storeKey: A });
    fireEvent.click(opens()!);
    const parties = within(screen.getByRole('list', { name: 'Who it is for' })).getAllByRole('listitem');
    expect(parties.map((party) => party.textContent)).toEqual(['✓planner', '✓builder']);
  });
});

describe('a ListAgents listing', () => {
  // The word cut (T81, T82, T84): the listing folds to one counted line that opens in place; no self line; each row's
  // Message on pointing or focus within it, and while its box is open
  it('is one line counting the agents it listed, which opens to each section with its count, names, refs and extras; Message opens the composer addressed to the name', async () => {
    live();
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.result('l1', 'This session is repo-a [1] — x.\n\nPeer sessions (1):\n  repo-b [61303a]  ·  interactive  ·  idle\n  (… 2 more not shown)');
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    const actions = spyActions();
    const { container } = renderRow(row, { storeKey: A, actions });
    const fold = screen.getByRole('button', { name: 'Listed 1 agent' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Peer sessions · 1')).toBeNull();
    fireEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByText(/This session is/)).toBeNull();
    expect(screen.getByText('Peer sessions · 1')).toBeTruthy();
    expect(screen.getByText('repo-b')).toBeTruthy();
    expect(screen.getByText('61303a')).toBeTruthy();
    expect(screen.getByText('interactive · idle')).toBeTruthy();
    expect(screen.getByText('(… 2 more not shown)')).toBeTruthy();
    const message = screen.getByRole('button', { name: 'Message repo-b' });
    expect(message.hasAttribute('data-on-hover')).toBe(true);
    fireEvent.click(message);
    const box = screen.getByRole('textbox', { name: 'Message via Session A' });
    expect(box.getAttribute('placeholder')).toBe('Message repo-b, via Session A…');
    expect(container.querySelector('label')).toBeNull();
    fireEvent.change(box, { target: { value: 'ping' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(actions.replyToPeer).toHaveBeenCalledExactlyOnceWith(A, { address: 'repo-b', name: 'repo-b', mode: 'message' }, 'ping');
  });

  // Task 2 fix round 1: the fold unmounts its body, so the box's draft and its start's refusal are kept above it
  it('keeps a typed message and a start’s refusal across closing the listing, its row unmounting, and opening it again', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ engine: new Map(), records: new Map([[A, record(A, { title: { text: 'Session A', source: 'user' } })]]) });
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.result('l1', 'Peer sessions (1):\n  repo-b [61303a]  ·  idle');
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    const disclosures = new Disclosures();
    const first = renderRow(row, { storeKey: A, disclosures });
    fireEvent.click(screen.getByRole('button', { name: 'Listed 1 agent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Message repo-b' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ping' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    fireEvent.click(screen.getByRole('button', { name: 'Listed 1 agent' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull()); // the body unmounts once its close has run
    await act(() => fake.reply('session.acquire', { status: 'missing_directory', appSessionId: bareOf(A), directory: '/gone' })); // refused while folded
    first.unmount(); // its row virtualised away and back
    renderRow(row, { storeKey: A, disclosures });
    fireEvent.click(screen.getByRole('button', { name: 'Listed 1 agent' }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('ping');
    expect(screen.getByText('Directory not found: /gone')).toBeTruthy();
    delete (window as { maws?: unknown }).maws;
  });

  // Fix wave (scalpel-2#1): a send that returns after the fold remounted the box reaches the box now shown, which opens
  // again, empty, rather than staying closed over the sent draft
  it('lets a send that answers after the listing folded and opened again clear and open the box now shown', async () => {
    live();
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.result('l1', 'Peer sessions (1):\n  repo-b [61303a]  ·  idle');
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    let answer!: () => void;
    const actions: TranscriptActions = { ...spyActions(), replyToPeer: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))) };
    const disclosures = new Disclosures();
    renderRow(row, { storeKey: A, actions, disclosures });
    const fold = screen.getByRole('button', { name: 'Listed 1 agent' });
    fireEvent.click(fold);
    fireEvent.click(screen.getByRole('button', { name: 'Message repo-b' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ping' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(actions.replyToPeer).toHaveBeenCalledOnce();
    fireEvent.click(fold);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull()); // the box unmounts with the fold
    fireEvent.click(fold);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box.disabled).toBe(true); // still sending
    expect(box.value).toBe('ping');
    await act(async () => answer());
    expect(box.disabled).toBe(false);
    expect(box.value).toBe('');
  });

  it('keeps two rows of one name apart: each its own Message disclosure', () => {
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.result('l1', 'This session is repo-a [1] — x.\n\nSubagents (2):\n  worker  ·  running\n  worker  ·  completed\n\nPeer sessions (1):\n  worker [61303a]  ·  idle');
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    const { container } = renderRow(row, { storeKey: A });
    fireEvent.click(screen.getByRole('button', { name: 'Listed 3 agents' }));
    const buttons = screen.getAllByRole('button', { name: 'Message worker' });
    expect(buttons).toHaveLength(3);
    fireEvent.click(buttons[1]!);
    expect(buttons.map((button) => button.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false']);
    expect(container.querySelectorAll('[data-part="peer-composer"]')).toHaveLength(1);
  });
});
