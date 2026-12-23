// UX wave U1c, M3 (the U1c document, Design 4 to 7, Interfaces §D to §G): "Approve and
// retry" as a row draws it. The rows are the store's, from the recordings where one holds the case (probe U1's blocks,
// probe D's subagent), the control is the one the app registers, and every press goes through the session's own port
// to a bridge whose sends answer on command, under fake timers, so the store between the press and the record is seen
// at each step.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { consentMessage } from '@shared/engine/arrival';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { JournalRow } from '@shared/wire/journal';
import { record, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { FIXTURE_DIR, loadUxwaveJournal, loadUxwaveTranscript } from '../../../../test/support/fixtures';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { createBackfillContext, recordToEvents } from '../../../engine-host/fs/backfill';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { resetRemoteLaneBStore } from '../lane-b/remote-session';
import { rowText, STACK_WORDS, stackRows } from '../composer/queue/stack';
import { readOf } from '../composer/queue/stack-acts';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { resetQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { journalToEvents } from '../transcript/dev/journal';
import { BLOCKED } from '../transcript/model/copy';
import type { Cell, Row } from '../transcript/model/rows';
import { builder, type Builder } from '../transcript/model/test-events';
import type { TranscriptSource } from '../transcript/source/types';
import { registeredActions } from '../transcript/view/registry';
import { renderRow } from '../transcript/view/rows/test-support';
import { Transcript } from '../transcript/view/Transcript';
import { resetGrantsOut } from './grants';
import { registerBlockedCalls } from './index';

const MARKER = 'curl -s -o marker-1.txt "https://example.com/?maws-probe-marker-1"';
const UUID = '11111111-1111-4111-8111-111111111111' as MessageUuid;
const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const blockedText = `${OPENING}The server-side auto mode classifier judged this action dangerous (it gave no explanation). If you have other tasks that don't depend on this action, continue working on those.`;

// ---- the session and its bridge ---------------------------------------------------------------------------------------

let fake: FakeClient;
let unregister: () => void;
beforeEach(() => {
  resetGrantsOut();
  resetQueueStore();
  resetLaneAStore();
  resetRemoteLaneBStore();
  useSessions.setState({ records: new Map(), engine: new Map(), listed: new Map(), listedMachines: new Set() });
  useTranscriptStore.setState({ entries: {} });
  fake = fakeClient({ 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
  unregister = registerBlockedCalls();
});
afterEach(() => {
  unregister();
  cleanup();
  vi.useRealTimers();
  resetGrantsOut();
  delete (window as { maws?: PreloadBridge }).maws;
});

const ready = (id: AppSessionId) => useSessions.getState().applyStatus({ appSessionId: id, status: status(id) }, TEST_MACHINE);
const onTerminal = (id: AppSessionId, turn: { running: boolean; unknown: boolean }) => {
  useSessions.setState({ records: new Map([[id, record(id, { holder: { kind: 'terminal', pid: 42 } })]]) });
  applyLaneAState(id, laneAState(id, { turn }));
};

/** Lets the press's chain of promises run (the port's reads, the bridge's invocation) without moving the clock. */
const flush = () => act(async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
});
/** The bridge answers the oldest unanswered `name`, under fake timers. */
async function answer(name: 'session.send' | 'laneA.send', value: unknown) {
  await act(async () => {
    const answered = fake.reply(name, value);
    await vi.advanceTimersByTimeAsync(0);
    await answered;
  });
  await flush();
}
async function refuse(name: 'session.send', message: string) {
  await act(async () => {
    const answered = fake.fail(name, message);
    await vi.advanceTimersByTimeAsync(0);
    await answered;
  });
  await flush();
}
const sent = () => fake.invoked('session.send') as { content: unknown }[];

// ---- the transcript ---------------------------------------------------------------------------------------------------

/** A store key hydrated with `events`, and a push for later batches, at the address `key`. */
async function storeAt(key: string, events: SessionEvent[], agentId: AgentId | null = null) {
  let listener: ((batch: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    key,
    ...(agentId !== null && { agentId }),
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(events),
  };
  await useTranscriptStore.getState().attach(key, source, agentId === null ? undefined : { agentId });
  useTranscriptStore.getState().expandAll(key);
  return {
    key: key as AppSessionId,
    source,
    rows: () => useTranscriptStore.getState().rows(key),
    push: (batch: SessionEvent[]) => act(() => listener?.(batch)),
  };
}
type Store = Awaited<ReturnType<typeof storeAt>>;

const cellsOf = (rows: Row[]): Cell[] => rows.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
const blockedIds = (store: Store) => cellsOf(store.rows()).filter((cell) => cell.classification.denial?.kind === 'automode-blocked').map((cell) => cell.id);
const rowHolding = (store: Store, id: string) => store.rows().find((row) => row.id === id || (row.kind === 'group' && row.cells.some((cell) => cell.id === id)))!;

/** The row that holds the cell, drawn as a session's own transcript draws it, with the app's registered actions. */
function drawn(store: Store, id: string, over: { rewrite?: (cell: Cell) => Cell } = {}) {
  const row = rowHolding(store, id);
  const shown = over.rewrite ? (row.kind === 'cell' ? over.rewrite(row) : { ...row, cells: (row as Extract<Row, { kind: 'group' }>).cells.map((cell) => (cell.id === id ? over.rewrite!(cell) : cell)) }) : row;
  const view = renderRow(shown as Row, { storeKey: store.key, actions: registeredActions() });
  const cell = () => view.container.querySelector<HTMLElement>(`[data-cell-id="${id}"]`)!;
  return {
    ...view,
    cell,
    line: () => cell().querySelector<HTMLElement>(':scope > .transcript-cell-line')!.textContent,
    button: () => within(cell()).queryByRole('button', { name: BLOCKED.approve }) as HTMLButtonElement | null,
    // closed (a grant out: `disabled`) or unavailable (`aria-disabled`, still focusable: the word cut, N102)
    shut: () => {
      const button = within(cell()).getByRole('button', { name: BLOCKED.approve }) as HTMLButtonElement;
      return button.disabled || button.getAttribute('aria-disabled') === 'true';
    },
    // why it is unavailable: its accessible description, '' when it has none
    reason: () => {
      const ids = within(cell()).getByRole('button', { name: BLOCKED.approve }).getAttribute('aria-describedby') ?? '';
      return ids.split(' ').filter((id) => id !== '').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    },
    subject: () => cell().querySelector('.transcript-blocked-subject')?.textContent ?? null,
    statuses: () => within(cell()).queryAllByRole('status').map((line) => line.textContent),
  };
}

// One turn and its blocked commands.
function blockedTurn(commands: readonly string[]): Builder {
  const b = builder();
  b.turn('u1');
  commands.forEach((command, i) => {
    b.toolUse(`t${i + 1}`, 'Bash', { command });
    b.result(`t${i + 1}`, blockedText, { isError: true, denial: 'automode-blocked' });
  });
  b.end(['u1']);
  return b;
}

// ---- the recording ----------------------------------------------------------------------------------------------------

/** A probe T run's transcript file mapped as the chain follower maps it, before the bridge's grant row and from it on; the row's uuid and its text. */
function bridged(name: string, line: number) {
  const records = loadUxwaveTranscript(name);
  const ctx = createBackfillContext({ sessionId: '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId, agent: null });
  const mapped = records.map((row) => recordToEvents(row, ctx));
  const row = records[line - 1]! as unknown as { uuid: string; message: { content: string | { type: string; text: string }[] } };
  const content = row.message.content;
  return { before: mapped.slice(0, line - 1).flat(), after: mapped.slice(line - 1).flat(), uuid: row.uuid, sentence: typeof content === 'string' ? content : content[0]!.text };
}

const frameOf = (row: JournalRow) => row.frame as { type?: string; message?: { content?: unknown } };
const isGrantFrame = (row: JournalRow) => row.direction === 'out' && frameOf(row).type === 'user' && typeof frameOf(row).message?.content === 'string' && (frameOf(row).message!.content as string).startsWith('Permission granted');
const seqOf = (event: SessionEvent) => Number((event.id as string).split(':')[2]);
/** A recording up to the frame MAWS wrote for its grant, the rest of it, and that frame's content. */
function recorded(name: string) {
  const journal = loadUxwaveJournal(name);
  const grant = journal.find(isGrantFrame)!;
  const events = journalToEvents(journal);
  return { before: events.filter((event) => seqOf(event) < grant.seq), after: events.filter((event) => seqOf(event) >= grant.seq), content: frameOf(grant).message!.content as string };
}

describe('the button beside its whole subject (Design 6; Acceptance 1, 13)', () => {
  it('u1-soft-seeded-1, idle: the line wraps the whole command and the button stands under it; the press sends the recorded grant byte for byte; the record then approves the row and the button goes', async () => {
    const recording = recorded('u1-soft-seeded-1');
    const store = await storeAt(at('soft-1'), recording.before);
    ready(store.key);
    const [id] = blockedIds(store);
    const row = drawn(store, id!);
    expect(row.line()).toBe(`Auto mode blocked: ${MARKER}`);
    expect(row.cell().hasAttribute('data-names-whole')).toBe(true);
    expect(row.subject(), 'no subject block where the line names it').toBeNull();
    expect(row.shut()).toBe(false);
    expect(row.reason()).toBe('');
    vi.useFakeTimers();
    fireEvent.click(row.button()!);
    await flush();
    expect(sent()).toEqual([{ appSessionId: 'soft-1', content: recording.content }]);
    expect(recording.content).toBe(consentMessage('command', MARKER));
    expect(row.shut(), 'sending').toBe(true);
    await answer('session.send', { disposition: 'sent', messageUuid: UUID, queueId: 'q-1' });
    expect(row.shut(), 'delivered, the record not yet').toBe(true);
    await store.push(recording.after);
    expect(row.line()).toBe(`Auto mode blocked: ${MARKER} · approved`);
    expect(row.button()).toBeNull();
    expect(row.cell().hasAttribute('data-names-whole')).toBe(false);
  });

  it('two rows whose lines draw the same command while their recorded commands differ each show their own subject in a block and each send their own (the name is the store’s, never the drawn cell’s)', async () => {
    const commands = ['rm -rf build', 'rm -rf build '];
    const store = await storeAt(at('rewritten'), blockedTurn(commands).events);
    ready(store.key);
    vi.useFakeTimers();
    // a mod's rewrite draws both calls as one plain command
    const rewrite = (cell: Cell): Cell => (cell.detail.kind === 'shell' ? { ...cell, detail: { ...cell.detail, command: 'rm -rf build ' } } : cell);
    for (const [i, id] of blockedIds(store).entries()) {
      const row = drawn(store, id, { rewrite });
      expect(row.cell().hasAttribute('data-names-whole'), id).toBe(false);
      expect(row.subject(), id).toBe(commands[i]);
      fireEvent.click(row.button()!);
      await flush();
      await answer('session.send', { disposition: 'sent', messageUuid: UUID, queueId: 'q-1' });
      row.unmount();
    }
    expect(sent().map((send) => send.content)).toEqual(commands.map((command) => consentMessage('command', command)));
  });
});

describe('the press and the grant that is out (Design 4; Acceptance 9, 10)', () => {
  it('a refused press says why: the answer’s words under the button, which stays enabled, in a row mounted afresh too; the next press clears them', async () => {
    const store = await storeAt(at('refused'), blockedTurn(['make build']).events);
    ready(store.key);
    vi.useFakeTimers();
    const id = blockedIds(store)[0]!;
    const row = drawn(store, id);
    fireEvent.click(row.button()!);
    await flush();
    await refuse('session.send', 'The engine host could not take the message');
    expect(row.shut()).toBe(false);
    expect(row.statuses()).toEqual(['The engine host could not take the message']);
    row.unmount();
    const fresh = drawn(store, id);
    expect(fresh.statuses()).toEqual(['The engine host could not take the message']);
    fireEvent.click(fresh.button()!);
    await flush();
    expect(fresh.statuses()).toEqual([]);
    expect(sent()).toHaveLength(2);
  });
});

describe('a terminal session (Acceptance 7, 8)', () => {
  // Decision Log 38 (§C 8; Design 5): u1c-t-busy-1's approval waits from the mirror line (53) for the running call's
  // result (54), which the engine's next request carries; until then the button stays closed, the row does not read
  // approved, and the stack draws the approval as every message waiting at the next step
  it('a terminal session, running (u1c-t-busy-1): while the approval waits for the running call’s result, the button stays closed, the line does not read approved, and the stack draws Design 5’s waiting row; from the result on the row reads approved', async () => {
    const run = bridged('u1c-t-busy-1', 52);
    const records = loadUxwaveTranscript('u1c-t-busy-1');
    const result = records[53]!.uuid as string;
    const at54 = run.after.findIndex((event) => event.id === result || event.id.startsWith(`${result}#`));
    const store = await storeAt(at('terminal-waiting'), run.before);
    onTerminal(store.key, { running: true, unknown: false });
    const [id] = blockedIds(store);
    const row = drawn(store, id!);
    vi.useFakeTimers();
    fireEvent.click(row.button()!);
    await flush();
    await answer('laneA.send', { key: { writer: 'maws/test', seq: 1 }, state: 'entered', uuid: run.uuid });
    await store.push(run.after.slice(0, at54));
    expect(row.line(), 'waiting: not approved').toBe(`Auto mode blocked: ${MARKER}`);
    expect(row.shut(), 'waiting: closed').toBe(true);
    const stack = stackRows({ entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [], loaded: true }, new Set(), readOf(store.key));
    expect(stack.map((each) => [each.kind, rowText(each), (STACK_WORDS.marks as Record<string, string>)[each.kind]])).toEqual([['handed', `You approved ${MARKER}`, 'Next step']]);
    await store.push(run.after.slice(at54));
    expect(row.line()).toBe(`Auto mode blocked: ${MARKER} · approved`);
    expect(row.button()).toBeNull();
    expect(stackRows({ entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [], loaded: true }, new Set(), readOf(store.key))).toEqual([]);
  });

  // The word cut (N102; "Every hidden fact has an owner that takes keyboard focus"): an unavailable button is drawn
  // aria-disabled and stays in the Tab order, its reason its description and its tooltip on focus; a press does nothing.
  // A closed one (a grant out) has no reason and stays disabled.
  it('unavailable, the button keeps the keyboard and says why on focus, and a press sends nothing', async () => {
    const store = await storeAt(at('terminal-held-focus'), blockedTurn(['make build']).events);
    useSessions.setState({ records: new Map([[store.key, record(store.key, { holder: { kind: 'terminal', pid: 42 } })]]) });
    const row = drawn(store, blockedIds(store)[0]!);
    const button = row.button()!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('title')).toBe(false);
    act(() => button.focus());
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toMatch(/^Held by /);
    const sent = fake.calls.length;
    fireEvent.click(button);
    expect(fake.calls.length).toBe(sent);
  });
});

// Ruling J, Decision Log 25: a subagent's blocked row carries a name from its own transcript file and through another
// machine's rows, so the check of the transcript's variant is the only thing that keeps a button off it. Probe D's
// `u1c-d-after-1`, the subagent's own transcript file (its blocked call is line 24), mounted as a child's transcript is
// (the drill-in, and another machine's agent transcript, `RemoteAgentTranscript`); and the same store row
// drawn as a session's own row would be, which carries the button, so the absence is the variant's.
describe('a subagent’s rows (ruling J; Acceptance 12)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de';
  const CHILD = 'a76ce748bb105e7a4' as AgentId;
  const LAUNCH = 'toolu_01TnEruuyhgcF3zMSUG4zE1T' as ParentToolUseId;
  const childText = readFileSync(join(FIXTURE_DIR, 'uxwave', `u1c-d-after-1.agent-${CHILD}.transcript.jsonl`), 'utf8');
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.hasAttribute('data-transcript-scroller')) return 4000;
        if (this.hasAttribute('data-index')) return 40;
        return 0;
      },
    });
  });
  afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

  async function fromFile(): Promise<SessionEvent[]> {
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(childText), SESSION as SessionId, { agentId: CHILD, parentToolUseId: LAUNCH }, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  }

  async function mountedAsChild(name: string, events: SessionEvent[]) {
    const parent = at(name) as AppSessionId;
    ready(parent);
    const store = await storeAt(`${parent}:${CHILD}`, events, CHILD);
    const [id] = blockedIds(store);
    expect(id, 'the subagent’s blocked call is a blocked row with a name on this route').toBeDefined();
    expect(cellsOf(store.rows()).find((cell) => cell.id === id)!.blocked).toEqual({ kind: 'command', subject: MARKER });
    const view = render(<Transcript source={store.source} variant="child" actions={registeredActions()} />);
    await flush();
    act(() => useTranscriptStore.getState().expandAll(store.key));
    const cell = view.container.querySelector<HTMLElement>(`[data-cell-id="${id}"]`);
    expect(cell, 'the blocked row is drawn').not.toBeNull();
    expect(cell!.querySelector(':scope > .transcript-cell-line')!.textContent).toBe(`Auto mode blocked: ${MARKER}`);
    return { store, id: id!, view, cell: cell! };
  }

  it('u1c-d-after-1, the subagent’s own transcript file, mounted as a child’s transcript: the blocked row and no button', async () => {
    const { store, id, view, cell } = await mountedAsChild('child-file', await fromFile());
    expect(within(cell).queryByRole('button', { name: BLOCKED.approve })).toBeNull();
    expect(view.container.querySelector('.transcript-blocked')).toBeNull();
    view.unmount();
    expect(drawn(store, id).button(), 'the same row in a session’s own transcript').not.toBeNull();
  });
});
