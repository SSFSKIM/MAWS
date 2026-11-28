// E7 (M2): the rows of messages between sessions and agents and of a listing, and the Reply composer under them (E7
// execution document, Design §4): real rows from the model, a spy `replyToPeer`, a hand-held `peerReplies` source. UX
// wave U3 (O-12; the U3a document, Acceptance 3): every message is one line, the line itself opens the whole message.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { OrgMember } from '@shared/ipc/schema/org'; // P5 O15 M2b
import { bareOf } from '@shared/machine/address';
import { digest, record, status } from '../../../../../../test/support/builders';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { at } from '../../../../../../test/support/machine';
import { useSessions } from '../../../stores/sessions';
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
const inbound = (text = 'hello from B') =>
  derived((b) => {
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    b.emit('peer.message', { messageUuid: uuid('p1'), from: B, fromSession: null, fromName: 'repo-b', fromMode: null, fromPlugin: null, hopChain: [], text, midTurn: false, lineage: 'peer', replyable: true });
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

const live = () => useSessions.setState({ engine: new Map([[A, status(A)]]), records: new Map([[A, record(A, { title: { text: 'Session A', source: 'user' } })]]) });

beforeEach(() => useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() }));
afterEach(cleanup);

describe('a message from another session', () => {
  it('leads with ← and reads @sender and the preview, its accessible name keeping Message from, its bare address no tip; Reply opens the composer, which sends through replyToPeer', async () => {
    live();
    const { source } = replies();
    const actions: TranscriptActions = { ...spyActions(), peerReplies: source };
    const { container } = renderRow(inbound(), { storeKey: A, actions });
    // the owner's ruling on board ticket 815 (2026-11-28): a tip that would hold only the address is none, and nothing
    // stands under the line for it; the line stays the one control, Reply after it
    const line = screen.getByText('@repo-b').closest('button')!;
    expect([accessibleDescription(line), line.getAttribute('aria-describedby')]).toEqual(['', null]);
    act(() => line.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(container.querySelector('[data-touch-fact]')).toBeNull();
    expect(container.querySelector<HTMLElement>('.transcript-peer')?.dataset.address).toBe(B); // what the agents probe reads
    expect(screen.getByText('hello from B')).toBeTruthy();
    // the word cut (T73, ruled): the direction is the arrow, the old words the line's accessible lead
    expect(container.querySelector('.transcript-line-mark')?.textContent).toBe('←');
    expect(container.querySelector('.transcript-line-text')?.textContent).toBe('@repo-b: hello from B');
    expect(screen.getByRole('button', { name: /^Message from @repo-b ?: hello from B$/ })).toBeTruthy(); // jsdom's name sets the name span apart
    expect(container.querySelector('.transcript-line-words .sr-only')?.textContent).toBe('Message from '); // drawn: the arrow alone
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

  it('is closed with the reason when the session is not running here', () => {
    renderRow(inbound(), { storeKey: A });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const box = screen.getByRole('textbox');
    expect((box as HTMLTextAreaElement).disabled).toBe(true);
    expect(box.getAttribute('placeholder')).toBe('Replying needs the session running here');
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

  // The touch rule (ticket 830): where nothing points, the why stands under the line, drawn by the stylesheet alone
  // (ui/touch-fact.test.tsx) and hidden from assistive technology, which hears it as the line's description; outside the
  // live line, so nothing extra is announced; a failure has no why and draws none
  it('stands why it waits under the line for a screen that cannot point, hidden from assistive technology', () => {
    live();
    const { source, put } = replies();
    renderRow(inbound(), { storeKey: A, actions: { ...spyActions(), peerReplies: source } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    put(B, { text: 'on it', state: { kind: 'forwarded' } });
    const line = screen.getByRole('status');
    const fact = [...line.parentElement!.children].find((element) => element.hasAttribute('data-touch-fact'))!; // under the line
    expect([fact.getAttribute('data-touch-fact'), fact.getAttribute('aria-hidden')]).toEqual(['block', 'true']);
    expect(fact.textContent).toBe('Session A is replying with SendMessage');
    expect(fact.textContent).toBe(document.getElementById(line.getAttribute('aria-describedby')!)!.textContent);
    expect(line.querySelector('[data-touch-fact]')).toBeNull();
    put(B, { text: 'on it', state: { kind: 'failed', message: 'the engine discarded it before starting it' } });
    expect(document.querySelector('.transcript-peer-composer [data-touch-fact]')).toBeNull();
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

  it('shows the whole message under the line when the line is clicked, and offers no Reply when the sender cannot be reached', () => {
    const row = inbound('first line\nsecond line');
    renderRow({ ...row, peer: { ...row.peer!, replyTo: null } }, { storeKey: A });
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    expect(screen.queryByText(/second line/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Message from @repo-b/ }));
    expect(screen.getByText(/second line/).textContent).toBe('first line\nsecond line');
  });

  // The architect's ruling of 2026-11-13 (the M2 review's finding 1): a line drawn in the one-line ellipsis style is the
  // control whether or not its words fit, since a narrower column cuts it
  it('is the control even when its words are the whole message, and opened shows the whole text', () => {
    const { container } = renderRow(inbound('  just this  \n'), { storeKey: A });
    const line = screen.getByRole('button', { name: /^Message from @repo-b/ });
    expect(line.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(line);
    expect(container.querySelector('.transcript-peer-body')?.textContent).toBe('  just this  \n');
  });

  it('draws a subagent’s message and a send to it as the same control, each opening to its whole message', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('ag1', 'Agent', { description: 'Survey notes', subagent_type: 'general-purpose', prompt: 'go' });
      b.emit('subagent.started', { taskId: task('a1'), toolUseId: tool('ag1'), description: 'Survey notes', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: 'go' });
      b.toolUse('s1', 'SendMessage', { to: 'a1', message: 'look again' });
      b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: 'found it' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    expect(rows.map((row) => row.direction)).toEqual(['to_child', 'from_child']);
    for (const [row, whole] of [[rows[0]!, 'look again'], [rows[1]!, 'found it']] as const) {
      const { container } = renderRow(row, { storeKey: A });
      fireEvent.click(screen.getByRole('button', { name: `${row.direction === 'to_child' ? 'Sent to' : 'Message from'} ${row.text}` }));
      expect(container.querySelector('.transcript-peer-body')?.textContent).toBe(whole);
      cleanup();
    }
  });

  // Task 2 fix round 1 (T73): routed up, a child's send to its parent still goes out to the party its line names
  it('draws a child’s send to its parent as sent: → and Sent to, as its copy does', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'SendMessage', { to: 'main', message: 'done here' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(rows[0]!, { storeKey: A });
    const line = screen.getByRole('button', { name: /^Sent to main ?: done here$/ });
    expect(line.textContent).toContain('→');
    expect(container.textContent).not.toContain('←');
  });
});

// UX wave U3 (O-12; the U3a document, Acceptance 3): the one message line.
describe('the message line', () => {
  it('is one line that never wraps: the preview is one text node inside the container that clips it with an ellipsis', () => {
    const { container } = renderRow(inbound(`${'x'.repeat(200)}\nmore`), { storeKey: A });
    const preview = container.querySelector('[data-part="preview"]')!;
    expect(preview.childNodes).toHaveLength(1);
    expect(preview.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(preview.closest('.transcript-line-text')).not.toBeNull();
    expect(container.querySelector('.transcript-peer')!.querySelectorAll('.transcript-line')).toHaveLength(1);
  });

  it('leaves a leading @address token out of the preview and keeps it in the opened message', () => {
    const { container } = renderRow(inbound('@notes-main please rerun the build'), { storeKey: A });
    expect(container.querySelector('[data-part="preview"]')?.textContent).toBe('please rerun the build');
    fireEvent.click(screen.getByRole('button', { name: /^Message from @repo-b/ }));
    expect(container.querySelector('.transcript-peer-body')?.textContent).toBe('@notes-main please rerun the build');
  });

  it('opens and closes on a click, on Enter and on Space, and has no “Show the whole message” button', async () => {
    const user = userEvent.setup();
    const { container } = renderRow(inbound('first line\nsecond line'), { storeKey: A });
    const line = screen.getByRole('button', { name: /^Message from @repo-b/ });
    const body = () => container.querySelector('.transcript-peer-body');
    expect(screen.queryByRole('button', { name: 'Show the whole message' })).toBeNull();
    await user.click(line);
    expect(body()).not.toBeNull();
    expect(line.getAttribute('aria-expanded')).toBe('true');
    await user.click(line);
    await waitFor(() => expect(body()).toBeNull()); // board ticket 850: once its close has run
    line.focus();
    await user.keyboard('{Enter}');
    expect(body()).not.toBeNull();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(body()).toBeNull()); // board ticket 850: once its close has run
    await user.keyboard(' ');
    expect(body()).not.toBeNull();
    await user.keyboard(' ');
    await waitFor(() => expect(body()).toBeNull()); // board ticket 850: once its close has run
  });

  it('offers Reply at the line’s end where the sender can be answered, drawn on pointing or focus, and keeps it shown while its composer is open (T75)', () => {
    const { container } = renderRow(inbound(), { storeKey: A });
    const reply = screen.getByRole('button', { name: 'Reply' });
    expect(reply.hasAttribute('data-on-hover')).toBe(true);
    const root = container.querySelector('.transcript-peer')!;
    expect(reply.closest('.transcript-line')).not.toBeNull();
    expect(reply.closest('.transcript-line-words')).toBeNull(); // outside the words, so a cut line keeps it
    expect(root.hasAttribute('data-replying')).toBe(false);
    fireEvent.click(reply);
    expect(root.hasAttribute('data-replying')).toBe(true);
    expect(screen.getByRole('textbox')).toBeTruthy();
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
    expect(screen.getByText('@repo-b')).toBeTruthy();
    expect(owners()).toBeNull();
    cleanup();
    renderRow(inbound(), { storeKey: A });
    expect(owners()).toBeNull();
  });

  it('names you first when you share it, the member when you don’t own it, and a name the store doesn’t hold as written', () => {
    const { container } = renderRow(labelled('ana@example.com, sam@example.com'), { storeKey: A });
    expect(owners()?.textContent).toBe('you, Ana');
    expect(container.querySelector('.transcript-line-text')?.textContent).toBe('@repo-b (you, Ana): hello from B'); // after the name, in parentheses
    expect(accessibleDescription(owners()!.closest('button')!)).toBe(`${B} · you <sam@example.com>, Ana <ana@example.com>`); // ticket 815: after the address, in the line's tip
    cleanup();
    renderRow(labelled('ana@example.com'), { storeKey: A });
    expect(owners()?.textContent).toBe('Ana');
    cleanup();
    renderRow(labelled('zed@example.com, mem-ana'), { storeKey: A });
    expect(owners()?.textContent).toBe('zed@example.com, Ana');
    expect(accessibleDescription(owners()!.closest('button')!)).toBe(`${B} · zed@example.com, Ana <ana@example.com>`);
  });

  // Ticket 815's touch rule: where nothing points, the owners with their emails stand under the line after the address,
  // as the tip lists them; owners whose list adds nothing to the drawn label leave the address alone there
  it('stands every owner with its email under the line, after the address, where the list says more than the label', () => {
    const { container } = renderRow(labelled('ana@example.com, sam@example.com'), { storeKey: A });
    const under = () => [...container.querySelector('.transcript-peer')!.children].find((element) => element.hasAttribute('data-touch-fact'));
    expect([under()?.textContent, under()?.getAttribute('aria-hidden')]).toEqual([`${B}\nyou <sam@example.com>, Ana <ana@example.com>`, 'true']);
    // with every owner a fact beyond the address, the tip leads with the address (the owner's ruling of 2026-11-28)
    act(() => container.querySelector<HTMLElement>('.transcript-line-words')!.focus());
    expect(screen.getByRole('tooltip').textContent).toBe(`${B}you <sam@example.com>, Ana <ana@example.com>`);
    cleanup();
    // an owner the label already names whole: the address alone, so no tip and nothing under the line
    const { container: unknown } = renderRow(labelled('zed@example.com'), { storeKey: A });
    expect(unknown.querySelector('[data-owners]')?.textContent).toBe('zed@example.com');
    expect(unknown.querySelector('[data-touch-fact]')).toBeNull();
    expect(unknown.querySelector('.transcript-line-words')!.getAttribute('aria-describedby')).toBeNull();
  });
});

describe('a message sent to another session, and a subagent’s report', () => {
  it('leads with → and reads @recipient with the send’s state at the line’s end, and the engine’s reason when it could not send', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'SendMessage', { to: 'nobody', message: 'hi' });
      b.result('s1', '{}', { structured: { success: false, message: "No agent named 'nobody' is reachable." } });
      b.toolUse('s2', 'SendMessage', { to: 'peer-c', message: 'waiting' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(rows[0]!, { storeKey: A });
    expect(container.querySelector('.transcript-line-mark')?.textContent).toBe('→'); // the word cut (T73)
    expect(container.querySelector('.transcript-line-text')?.textContent).toBe('@nobody: hi');
    expect(screen.getByRole('button', { name: /^Sent to @nobody ?: hi$/ })).toBeTruthy();
    expect(screen.getByText('Not sent').closest('.transcript-line-words')).toBeNull(); // at the end, outside the cut words
    expect(container.querySelector('.transcript-line')?.lastElementChild?.textContent).toBe('Not sent');
    expect(screen.getByText("No agent named 'nobody' is reachable.")).toBeTruthy();
    cleanup();
    renderRow(rows[1]!, { storeKey: A });
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });

  // Ticket 815's touch rule: a send's own summary, which the line's tip shows, stands over the opened message where
  // nothing points, unless it is the message itself
  it('stands a send’s summary over its opened message where nothing points, unless the summary is the message', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('s1', 'SendMessage', { to: B, message: 'reply\nmore', summary: 'Answer B' });
      b.toolUse('s2', 'SendMessage', { to: B, message: 'same words', summary: 'same words' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(rows[0]!, { storeKey: A });
    expect(container.querySelector('.transcript-peer-body')).toBeNull(); // closed: under the line, the address alone
    fireEvent.click(screen.getByRole('button', { name: /^Sent to/ }));
    const body = container.querySelector('.transcript-peer-body')!;
    const summary = body.previousElementSibling!;
    expect([summary.textContent, summary.getAttribute('data-touch-fact'), summary.getAttribute('aria-hidden')]).toEqual(['Answer B', 'block', 'true']);
    cleanup();
    const { container: same } = renderRow(rows[1]!, { storeKey: A });
    fireEvent.click(screen.getByRole('button', { name: /^Sent to/ }));
    expect(same.querySelector('.transcript-peer-body')?.previousElementSibling).toBeNull();
  });

  it('reads a hand-back as Report from its agent and the report’s first line; the line opens the whole report', () => {
    const [row] = derived((b) => {
      b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
      b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: '[Subagent hand-back] Framed. The report follows:\n  all done\n  and checked' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(row!, { storeKey: A });
    expect(screen.getByText('Report from a1: all done')).toBeTruthy(); // keeps its words and the › mark (T73)
    expect(container.querySelector('.transcript-line-mark')?.textContent).toBe('›');
    expect(container.querySelector('.transcript-peer-body')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Report from a1/ }));
    expect(container.querySelector('.transcript-peer-body')?.textContent).toBe('all done\nand checked');
  });

  it('reads a plain agent message as its first line, the whole of it behind the disclosure', () => {
    const [row] = derived((b) => {
      b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
      b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: 'first line\nsecond line' });
    }).filter((row): row is Message => row.kind === 'agent_message');
    const { container } = renderRow(row!, { storeKey: A });
    expect(container.querySelector('.transcript-line-mark')?.textContent).toBe('←');
    expect(container.querySelector('.transcript-line-text')?.textContent).toBe('a1: first line');
    expect(screen.queryByText(/second line/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Message from a1: first line' }));
    expect(screen.getByText(/second line/).textContent).toBe('first line\nsecond line');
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

  it('a result it could not read as a listing reads its notes as they came, with nothing to fold', () => {
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.result('l1', 'Messaging is off.');
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    renderRow(row, { storeKey: A });
    expect(screen.getByText('Messaging is off.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says it is listing until the result arrives, with the quiet spinner beside its words', async () => {
    const row = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
    }).find((r): r is Extract<Row, { kind: 'agent_list' }> => r.kind === 'agent_list')!;
    const { container } = renderRow(row, { storeKey: A });
    expect(screen.getByText('Listing agents…')).toBeTruthy(); // the word cut (T85)
    expect(screen.queryByRole('button')).toBeNull(); // nothing to open yet
    // the word cut (Acceptance 5; task 2 fix round 1): the app's quiet spinner where the static glyph stood, the words its name
    expect(await screen.findByRole('progressbar', { name: 'Listing agents…' })).toBeTruthy();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('a listing and a send whose turn closed with no result say they were never answered, not busy (scale-review C scalpel-1#1)', () => {
    const rows = derived((b) => {
      b.turn('u1');
      b.toolUse('l1', 'ListAgents', {});
      b.toolUse('s1', 'SendMessage', { to: 'peer-c', message: 'waiting' });
      b.emit('process.exited', { code: null, signal: 'SIGKILL', reason: 'crash', lostAttentionCount: 0, budget: null });
    });
    const { container } = renderRow(rows.find((r) => r.kind === 'agent_list')!, { storeKey: A });
    expect(screen.getByText('Listing the agents was never answered')).toBeTruthy();
    expect(container.querySelector('[aria-busy]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderRow(rows.find((r) => r.kind === 'agent_message')!, { storeKey: A });
    expect(screen.getByText('Never answered')).toBeTruthy();
    expect(screen.queryByText('Sending')).toBeNull();
  });
});
