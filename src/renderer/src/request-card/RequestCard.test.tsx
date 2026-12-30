import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { RUN_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { leaveRl2, overRl2 } from '../test-support/code-disk'; // RW10 G10
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import { commentsMessage } from '@shared/anchor/message'; // UX wave U5a
import { loadJournal } from '../../../../test/support/fixtures'; // board ticket 714
import { journalToEvents } from '../transcript/dev/journal'; // board ticket 714
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { record, status } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { connectKeys } from '../keymap/dispatcher';
import { bindingsOf } from '../keymap/useKeyChord';
import { ANSWER_CONFIRM_MS, selectPendingOf, useAttention } from '../stores/attention';
import { newerTurnSince } from '../composer/resubmit-seam';
import { resetComposerStore, setInlineEdit, useComposerStore } from '../stores/composer';
import { useNotices } from '../stores/notices';
import { useHosts } from '../stores/hosts';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { remoteSessionState } from '../lane-b/test-support/remote-session';
import { hostStatus, supervisorStatus } from '../test-support/host-status';
import { resetShellStores } from '../test-support/shell-stores';
import { layOutPrompts } from '../test-support/prompt-layout'; // UX wave U1b M4
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { currentSet } from '../stores/layout-model';
import { registerPanelTool } from '../panel/host'; // UX wave U6b-1
import { filesTool } from '../tools/code/files/FilesTool'; // UX wave U6b-1
import { ipcSource, useTranscriptStore } from '../transcript';
import { builder, uuid } from '../transcript/model/test-events';
import { browserTool } from '../tools/browser/BrowserTool';
import { RequestCard, type Placement } from './RequestCard';
import { fixtureRequest, itemFor, permission, syntheticRequest, type RequestEvent } from './test-requests';
import { accessibleDescription } from '../test-support/accessible-text'; // board ticket 815

const APP = at('app-test' as AppSessionId);
const MAIN_APP = bareOf(APP); // P5 O6 M2: as main (the fake bridge) is asked
let fake: FakeClient;
let outcome: 'delivered' | 'not_pending' | 'write_failed' = 'delivered';
let sessionEvents: SessionEvent[] = []; // what `session.events` answers for APP (the transcript's IPC source)
let disconnect: () => void;
let layout: ReturnType<typeof layOutPrompts>; // UX wave U1b M4: the end's prompt in the window, for its guard

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  useNotices.setState({ notices: [] });
  outcome = 'delivered';
  sessionEvents = [];
  fake = fakeClient({ 'session.answer': () => ({ outcome }), 'session.events': () => ({ events: sessionEvents, lastSeq: sessionEvents.length, complete: true }) });
  window.maws = fake.client as unknown as PreloadBridge;
  disconnect = connectKeys();
  layout = layOutPrompts();
});
afterEach(() => {
  disconnect();
  cleanup();
  layout.restore();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: PreloadBridge }).maws;
  vi.useRealTimers();
});

const answers = () => fake.invoked('session.answer').map((input) => (input as { answer: unknown }).answer);

// A pane (C5's `data-pane`) holding the card in `placement`; a card placement sits in a focusable article, as C5's
// card in a session's status does.
function Pane({ index = 0, children }: { index?: 0 | 1; children: ReactNode }) {
  return (
    <section data-pane={index} aria-label={`pane ${index}`}>
      <button type="button">tab {index}</button>
      {children}
    </section>
  );
}

// UX wave U1b (M3): the end row's open card, in a row that takes focus as a transcript's row does (the row owns its keys;
// M4: a prompt's chords are the pane's, under its guard, as `EndRegion` draws it)
function EndRow({ children }: { children: ReactNode }) {
  return (
    <div tabIndex={-1} data-end-row="">
      {children}
    </div>
  );
}

// Where a test draws the card: a placement, or `end`, the transcript's end row as `EndRegion` draws its open card
type Where = Placement | 'end';

function Card({ event, placement, item }: { event: SessionEvent; placement: Where; item: AttentionItem }) {
  if (placement === 'end')
    return (
      <EndRow>
        <RequestCard item={item} request={event} placement="inline" region="end" keys="pane" askInPlace paneIndex={0} />
      </EndRow>
    );
  const card = <RequestCard item={item} request={event} placement={placement} paneIndex={0} />;
  return placement === 'card' ? (
    <article tabIndex={0} aria-label={`article ${item.appSessionId}`}>
      {card}
    </article>
  ) : (
    card
  );
}

function mount(event: RequestEvent, placement: Where, over: Partial<AttentionItem> = {}) {
  const item = itemFor(event, APP, over);
  const view = render(
    <Pane>
      <Card event={event} placement={placement} item={item} />
    </Pane>,
  );
  return { item, view };
}

const press = async (key: string) => userEvent.setup().keyboard(key);
// UC-1 (§C): after a delivered answer the card stands as it was, `button` disabled, and draws no "Answered" line
const sentAsItWas = async (button: string) => {
  await waitFor(() => expect((screen.getAllByRole('button', { name: button }).at(-1) as HTMLButtonElement).disabled).toBe(true));
  expect(screen.queryByText(/Answered/)).toBeNull();
};
const focusOn = (element: HTMLElement) => act(() => element.focus());
const frame = () => document.querySelector<HTMLElement>('[data-end-row]')!; // UX wave U1b: the end card's own transcript row, which owns its keys
const article = () => screen.getByRole('article');
// UX wave U1a (§D): a permission prompt's keys, as the dispatcher reads them, and the 400 ms they wait after it appears
const CMD_ENTER = { key: 'Enter', code: 'Enter', metaKey: true };
const SHIFT_CMD_ENTER = { key: 'Enter', code: 'Enter', metaKey: true, shiftKey: true };
const ESCAPE = { key: 'Escape', code: 'Escape' };
const keyAt = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const KEY_GRACE_MS = 400;
const graceOver = () => act(() => void vi.advanceTimersByTime(KEY_GRACE_MS));
const flush = () => act(async () => {});
// UX wave U1b M2: a delivery is held by the request until its item leaves the list, so a case that answers one request
// again in a fresh card first lets the answered one leave, as its holder does
const answeredLeaves = () => act(() => useAttention.getState().applySnapshot([], TEST_MACHINE));
// A button's name as a reader hears it: its text without what is hidden from the accessibility tree (a key hint)
const nameOf = (b: HTMLElement) =>
  b.getAttribute('aria-label') ?? [...b.childNodes].filter((n) => !(n instanceof Element && n.getAttribute('aria-hidden') === 'true')).map((n) => n.textContent).join('').trim();
// The buttons that answer a permission prompt, left to right (the quiet reason button and the two carets aside)
const answerButtons = () => screen.queryAllByRole('button').map(nameOf).filter((name) => !/^tab \d|^Deny… with a reason$|^More (deny|allow) options$/.test(name));

const refusal = syntheticRequest('refusal-fallback-dialog');
const flaggedRead = syntheticRequest('flagged-read');
const unflaggedRead = syntheticRequest('flagged-read', (r) => delete r.requires_user_interaction);
const reapply = fixtureRequest('pass2', 'grant-reapply-start', 30);
const question = fixtureRequest('pass1', 'question-roundtrip', 137);
const skippedQuestion = fixtureRequest('pass3', 'question-deny', 108); // the probe's question skipped by a plain deny
// question-roundtrip's form with its previews dropped: picks must still wait for Next
const withoutPreviews = { ...question, questions: (question as Extract<RequestEvent, { kind: 'question.requested' }>).questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o, preview: null })) })) } as RequestEvent;
const elicitation = fixtureRequest('pass2', 'dialogs', 41);
const plan = { ...permission(), kind: 'plan.requested', plan: '# Plan\n\n1. Split the parser\n2. Test it', input: {} } as Extract<RequestEvent, { kind: 'plan.requested' }>;

describe('a declared dialog kind with a payload it does not declare', () => {
  it('a declared kind whose payload fails its schema is treated as undeclared', () => {
    mount({ ...refusal, payload: { originalModel: 'x' } } as RequestEvent, 'inline');
    expect(screen.getByText(/does not match the declared schema/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
  });
});

describe('edit prompt restores the initiating prompt', () => {
  // The session's history as its IPC source answers it; the card hydrates from that source for the read.
  const transcript = (events: SessionEvent[]) => void (sessionEvents = events);

  it('captures the newest human prompt with its pasted body and image, answers edit_prompt, and prefills after delivery', async () => {
    const b = builder();
    b.turn('u-0', 'earlier prompt');
    b.end(['u-0']);
    const body = 'line one\nline two\nline three';
    b.emit('turn.started', { userMessageUuid: uuid('u-1'), origin: 'human' });
    b.emit('user.message', {
      messageUuid: uuid('u-1'),
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        { type: 'text', text: `fix the <\\pasted_content> build\n\n<pasted_content id="1a2b">\n${body}\n</pasted_content id="1a2b">\n` }, // a typed tag, neutralised
      ],
      isReplay: false,
      isSynthetic: false,
      origin: 'human',
      bash: null,
    });
    b.text('msg-r', 0, 'I will not do that.'); // the retracted assistant rows follow the prompt
    transcript(b.events);

    outcome = 'delivered';
    mount(refusal, 'inline');
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'dialog', behavior: 'completed', result: 'edit_prompt' }]));
    // W3 (B6): the prompt's own bubble is edited in place, as a bubble's Edit edits it; nothing goes into the composer
    await waitFor(() => expect(useComposerStore.getState().inlineEdits.get(APP)).toBeDefined());
    const edit = useComposerStore.getState().inlineEdits.get(APP)!;
    expect(edit.text).toMatch(/^fix the <pasted_content> build\[Pasted text #1 \+3 lines\]/); // as typed, as history recall has it
    expect(edit.bodies).toEqual({ '[Pasted text #1 +3 lines]': body });
    expect(edit.images).toEqual([{ name: expect.any(String), mediaType: 'image/png', data: 'iVBORw0KGgo=' }]);
    expect(edit).toMatchObject({ messageUuid: 'u-1', seenCursor: 'u-1', kind: 'edit' });
    expect(useComposerStore.getState().prefills.get(APP)).toBeUndefined();
  });

  // UX wave U5a (M5; Decision Log 49): a message of several comments is the prompt the refusal interrupted, and its text
  // cannot be edited in place (one text cannot hold the comments' framing): the dialog offers Retry and Cancel only, and
  // never answers edit_prompt for it, also when the transcript changed between the render and the click.
  const SEVERAL = commentsMessage(
    [
      { anchor: { kind: 'browser-element', label: 'Save button', locator: 'form > button.save', pageUrl: 'https://example.com/signup' }, text: 'Make this primary.', screenshot: false },
      { anchor: { kind: 'browser-element', label: 'Page title', locator: 'main > h1', pageUrl: 'https://example.com/signup' }, text: 'Shorter.', screenshot: false },
    ],
    'main',
  );
  const held = async () => {
    await act(() => useTranscriptStore.getState().attach(APP, ipcSource(APP))); // a view mounted, then closed: the store keeps its entry
    act(() => useTranscriptStore.getState().detach(APP));
  };

  it('a kept entry nobody follows, whose last prompt was several comments: Edit prompt is offered, and a click on a current plain prompt edits it', async () => {
    const b = builder();
    b.turn('u-1', 'an earlier prompt');
    b.end(['u-1']);
    b.turn('u-2', SEVERAL);
    b.end(['u-2']);
    transcript([...b.events]);
    await held(); // the kept entry ends on the several comments
    b.turn('u-3', 'a newer plain prompt');
    transcript([...b.events]);
    mount(refusal, 'inline');
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'dialog', behavior: 'completed', result: 'edit_prompt' }]));
    await waitFor(() => expect(useComposerStore.getState().inlineEdits.get(APP)).toMatchObject({ text: 'a newer plain prompt', messageUuid: 'u-3', kind: 'edit' }));
  });

  it('a prompt that became a message of several comments between the render and the click: no edit_prompt, Retry and Cancel stay', async () => {
    const b = builder();
    b.turn('u-1', 'an earlier prompt');
    b.end(['u-1']);
    transcript([...b.events]);
    await held();
    mount(refusal, 'inline');
    const edit = screen.getByRole('button', { name: 'Edit prompt' });
    b.turn('u-2', SEVERAL);
    transcript([...b.events]);
    fireEvent.click(edit);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit prompt' })).toBeNull());
    await flush();
    expect(answers()).toEqual([]);
    expect(useComposerStore.getState().inlineEdits.get(APP)).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Retry with claude-sonnet-5' })).toBeTruthy();
  });

  // board ticket 714: a turn the person's answer to an asynchronous question opened alone holds no prompt of the person's
  // own, so there is none to edit: as for a message of several comments, the dialog offers Retry and Cancel only and never
  // answers edit_prompt, also when the click finds it after the render offered the button. The recording's prompt turn
  // ends at seq 153; the answer's envelope opens the next turn alone (pass3/p1-maws-ask-async)
  const ASK_ASYNC = loadJournal('pass3', 'p1-maws-ask-async');
  const upTo = (seq: number) => journalToEvents(ASK_ASYNC.filter((row) => row.seq <= seq));

  it('an answer that opened the newest turn alone, found by the click: no edit_prompt, Retry and Cancel stay', async () => {
    transcript(upTo(153));
    await held();
    mount(refusal, 'inline');
    const edit = screen.getByRole('button', { name: 'Edit prompt' });
    transcript(upTo(Infinity));
    fireEvent.click(edit);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit prompt' })).toBeNull());
    await flush();
    expect(answers()).toEqual([]);
    expect(useComposerStore.getState().inlineEdits.get(APP)).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Retry with claude-sonnet-5' })).toBeTruthy();
  });

  it('with no human prompt in the transcript the answer is still delivered and says there is nothing to edit', async () => {
    const b = builder();
    b.turn('p-1', 'a message from a peer', 'peer');
    transcript(b.events);
    mount(refusal, 'inline');
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'dialog', behavior: 'completed', result: 'edit_prompt' }]));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['No prompt to edit']));
    expect(useComposerStore.getState().prefills.size).toBe(0);
  });
});

describe('request card placements and delivery states', () => {
  it.each(['Learn more', 'Open'])('opens the session machine’s loopback address from %s rather than this Mac’s', async (label) => {
    const id = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    const url = 'http://localhost:5173/help';
    const event = (label === 'Open'
      ? { ...elicitation, mode: 'url', payload: { message: 'Connect', url } }
      : { ...refusal, dialogKind: 'auto_mode_server_fallback', payload: { title: 'Continue?', paragraphs: ['Details'], helpUrl: url } }) as RequestEvent;
    useLayout.setState({ hydrated: true });
    const unregister = registerPanelTool(browserTool);
    try {
      render(<Pane><Card event={event} placement="end" item={itemFor(event, id)} /></Pane>);
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(fake.invoked('layout.openExternal')).toEqual([]);
      await waitFor(() => expect(fake.invoked('browser.tabs.open')).toContainEqual(expect.objectContaining({ url, machine: OTHER_MACHINE })));
    } finally {
      unregister();
    }
  });

  it('opens links and files from a standalone plan in the requesting session', async () => {
    mount({ ...plan, plan: '[Website](https://example.com)\n\n[Source](/r/app.ts#L7)' } as RequestEvent, 'end');
    fireEvent.click(await screen.findByRole('link', { name: 'Website' }));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://example.com/' }]);
    // UX wave U6b-1: the file opens beside the requesting session's chat, as a tab of Files
    useLayout.setState({ hydrated: true });
    const unregister = registerPanelTool(filesTool);
    try {
      fireEvent.click(screen.getByRole('button', { description: '/r/app.ts' })); // board ticket 815: a path link's path is its tip
      const files = (useLayout.getState().panelBySession.get(APP)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
      expect(files.map((tab) => useLayout.getState().panelParams[tab.id])).toEqual([{ file: '/r/app.ts', line: 7, preview: true }]);
      expect(currentSet(useLayout.getState().main).panes.flatMap((pane) => pane.tabs).filter((tab) => tab.kind === 'file')).toEqual([]);
    } finally {
      unregister();
    }
  });

  it('a single-select pick waits for Next and can be changed, with the pager retaining the answer', async () => {
    mount(withoutPreviews, 'inline');
    const user = userEvent.setup();
    expect((screen.getByRole('button', { name: 'Show next question' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('radio', { name: 'Blue' }));
    expect(screen.getByText('1 of 2')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Red' }));
    expect(screen.getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('true');
    expect(answers()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('2 of 2')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show previous question' }));
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('true'); // the changed pick is kept
    await user.click(screen.getByRole('button', { name: 'Show next question' }));
    expect(screen.getByText('2 of 2')).toBeTruthy();
  });

  it('Other moves on with Next or Enter in its box, and its text is the answer', async () => {
    mount(question, 'inline');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Other…' }));
    expect(screen.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')).toBe('true'); // blank is no answer
    const box = screen.getByRole('textbox', { name: 'Other answer to Which color do you prefer?' });
    await user.type(box, 'Teal{Shift>}{Enter}{/Shift}green');
    expect(screen.getByText('1 of 2')).toBeTruthy(); // Shift+Enter is a new line in the answer, not Next
    await user.type(box, '{Enter}');
    expect(screen.getByText('2 of 2')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Pear' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'question', answers: { 'Which color do you prefer?': 'Teal\ngreen', 'Which fruits do you like?': 'Pear' } }]));
  });

  it('Skip leaves a question out of the reply; skipping the last sends the rest, and skipping every one sends none', async () => {
    const first = mount(question, 'inline');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Other…' }));
    await user.type(screen.getByRole('textbox', { name: 'Other answer to Which color do you prefer?' }), 'Teal'); // thought better of
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('2 of 2')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Apple' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'question', answers: { 'Which fruits do you like?': 'Apple' } }]));
    first.view.unmount();
    mount(skippedQuestion, 'inline');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(answers().at(-1)).toEqual({ kind: 'question', answers: {} })); // the engine: "The user did not answer the questions."
    await sentAsItWas('Skip');
  });

  it('at the end, digits pick, Enter is Next then Submit, and focus stays with its row across the steps', async () => {
    mount(question, 'end');
    focusOn(frame());
    await press('{Enter}');
    expect(screen.getByText('1 of 2')).toBeTruthy(); // nothing chosen: Enter does nothing
    await press('2');
    expect(screen.getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    await press('{Enter}');
    expect(screen.getByText('2 of 2')).toBeTruthy();
    expect(document.activeElement).toBe(frame());
    await press('1');
    await press('2');
    await press('{Enter}');
    await waitFor(() => expect(answers()).toEqual([{ kind: 'question', answers: { 'Which color do you prefer?': 'Blue', 'Which fruits do you like?': 'Apple, Pear' } }]));
  });

  it('a shared question advancing at the end of a pane\'s transcript restores focus there, not to the article', async () => {
    const item = itemFor(withoutPreviews, APP);
    render(
      <>
        <Pane>
          <Card event={withoutPreviews} placement="card" item={item} />
        </Pane>
        <Pane index={1}>
          <Card event={withoutPreviews} placement="end" item={item} />
        </Pane>
      </>,
    );
    const user = userEvent.setup();
    await user.click(within(frame()).getByRole('radio', { name: 'Red' }));
    await user.click(within(frame()).getByRole('button', { name: 'Next' }));
    expect(screen.getAllByText('2 of 2')).toHaveLength(2);
    expect(frame().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(article());
  });

  it('Esc declines the whole question with the plain permission deny pass3/question-deny seq 110 recorded, at the end and on a card', async () => {
    const first = mount(skippedQuestion, 'end');
    focusOn(frame());
    await press('{Escape}');
    // the answer C3's broker writes as the recorded deny (broker.test.ts pins the wire over the same fixture)
    await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'deny' }]));
    await sentAsItWas('Skip');
    first.view.unmount();
    mount(question, 'card');
    focusOn(article());
    await press('{Escape}');
    await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'deny' }, { kind: 'permission', decision: 'deny' }]));
  });

  it('the elicitation form for pass2/dialogs seq 41 has one required text input and accepts { color: teal }', async () => {
    mount(elicitation, 'inline');
    expect(screen.getByText('MAWS probe: pick a color')).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Color (required)' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect(screen.getByRole('alert').textContent).toBe('Color is required');
    expect(answers()).toEqual([]);
    await user.type(input, 'teal');
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'elicitation', action: 'accept', content: { color: 'teal' } }]));
  });

  it('an elicitation whose schema the form cannot map leaves Decline as the only action; Esc cancels nothing', async () => {
    const nested = { ...elicitation, payload: { ...((elicitation as Extract<RequestEvent, { kind: 'elicitation.requested' }>).payload as object), requested_schema: { type: 'object', properties: { address: { type: 'object' } } } } } as RequestEvent;
    mount(nested, 'end');
    expect(screen.getByText(/MAWS cannot show this form: address/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    focusOn(frame());
    await press('{Escape}');
    await press('{Enter}');
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'elicitation', action: 'decline' }]));
  });

  it("the plan's Clear context and implement confirms once and sends clear_and_implement with no feedback", async () => {
    mount(plan, 'inline');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Clear context and implement' }));
    expect(answers()).toEqual([]);
    expect(screen.getByRole('alert').textContent).toContain('This resets the conversation and starts a fresh turn seeded with the plan');
    await user.click(screen.getByRole('button', { name: 'Clear and implement' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'clear_and_implement', feedback: null }]));
  });

  it("the plan's Esc opens the feedback box and its Enter sends keep_planning with the feedback", async () => {
    mount(plan, 'end');
    focusOn(frame());
    await press('{Escape}');
    const box = screen.getByRole('textbox', { name: 'What should change in the plan' });
    expect(document.activeElement).toBe(box);
    await userEvent.setup().type(box, 'split step 2{Enter}');
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'keep_planning', feedback: 'split step 2' }]));
  });

  it("Enter in the Deny… with a reason textarea is a newline; ⌘Enter sends the deny with the reason", async () => {
    mount(reapply, 'end');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Deny… with a reason' }));
    const box = screen.getByRole('textbox', { name: 'Reason for denying' });
    await user.type(box, 'not here{Enter}try /tmp');
    expect((box as HTMLTextAreaElement).value).toBe('not here\ntry /tmp');
    expect(answers()).toEqual([]);
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'deny', message: 'not here\ntry /tmp' }]));
  });

  it('the caret menu denies and stops the turn', async () => {
    mount(reapply, 'inline');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More deny options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deny and stop the turn' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'deny_and_stop' }]));
  });

  it('a requires_user_interaction Read on a card has no allow button and no allow key, only Deny', async () => {
    vi.useFakeTimers();
    mount(flaggedRead, 'card');
    expect(screen.queryAllByRole('button').filter((b) => /^Allow|^Always allow/.test(nameOf(b) ?? ''))).toEqual([]);
    expect(answerButtons()).toEqual(['Deny']);
    expect(bindingsOf('request.accept')).toEqual([]);
    expect(bindingsOf('request.allowOnce')).toEqual([]);
    expect(bindingsOf('request.allowLasting')).toEqual([]);
    focusOn(article());
    graceOver();
    for (const init of [CMD_ENTER, SHIFT_CMD_ENTER, { key: 'Enter', code: 'Enter' }, { key: '1', code: 'Digit1' }]) keyAt(article(), init);
    keyAt(article(), ESCAPE); // Esc still denies
    await flush();
    expect(answers()).toEqual([{ kind: 'permission', decision: 'deny' }]);
  });

  it('the Manual mode remedy sends the raw default engine id for an auto-unavailable notice', async () => {
    const item = itemFor(permission(), APP, {
      kind: 'auto_mode_unavailable',
      request: { requestId: null, toolUseId: null, taskId: null, agentId: null },
      summary: 'Auto mode is unavailable for this session',
    });
    render(<RequestCard item={item} request={null} placement="inline" paneIndex={null} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Switch to Manual mode' }));
    expect(fake.invoked('session.setPermissionMode')).toEqual([{ appSessionId: MAIN_APP, mode: 'default' }]);
  });

  // UX wave U1a §H (M6, A14): the hover card offers what the one rule admits for its surface, each button gated by the
  // session's port on its own answer, by pointer click only; its layout is unchanged
  describe('the hover placement', () => {
    const LONG = ['cd /w/site', `npm run build -- --out ${'dist/'.repeat(40)}`, 'npm test'].join('\n');

    it('offers Allow once and Deny for a command of several long lines, its preview whole', async () => {
      mount(permission({ input: { command: LONG } }), 'hover');
      expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual(['tab 0', 'Open session', 'Deny', 'Allow once']);
      expect(screen.getByTestId('request-input').textContent).toBe(LONG);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Allow once' }));
      await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'allow', scope: 'once' }]));
    });

    it('answers nothing for a click a key synthesised, on Deny and on Allow once', async () => {
      mount(reapply, 'hover');
      for (const name of ['Deny', 'Allow once']) {
        const button = screen.getByRole('button', { name });
        focusOn(button);
        await press('{Enter}');
        await press(' ');
        fireEvent.click(button, { detail: 0 });
        fireEvent.click(button, { detail: 1 }); // no pointer press before it
      }
      expect(answers()).toEqual([]);
    });
  });
});

// UX wave U1a (M3, §D; l4-approvals-02 and A3 as this landing cuts them): the permission card is one line saying what is
// asked, the preview, three buttons with their keys on them, and the rule's file line only with a project rule. ⌘↩, ⇧⌘↩ and
// Esc answer from the end card's row (UX wave U1b) or a card's focused article, on a fresh press, once the prompt has been drawn for
// 400 ms; Enter and the digits answer no permission prompt.
describe('the permission card', () => {
  describe('what it reads', () => {
    // §D's order, for a tool whose preview does not carry the description itself (the review of M3): the preview, the
    // call's "Why", the engine's reason, then the buttons; a command's "Why" stays its preview's own, drawn once
    it('reads the preview, the call’s Why, the engine’s reason, then the buttons, for a tool that is not a command', () => {
      mount(permission({ toolName: 'Read', displayName: 'Read', input: { file_path: '/w/notes.txt' }, description: 'Check the release notes', decisionReason: 'An ask rule in the project matched' }), 'end');
      const order = [screen.getByTestId('request-input'), screen.getByText('Check the release notes'), screen.getByText('An ask rule in the project matched'), screen.getByRole('button', { name: 'Deny' })];
      for (const [before, after] of order.slice(0, -1).map((node, i) => [node, order[i + 1]!] as const)) {
        expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING, after.textContent ?? '').toBeTruthy();
      }
    });

    it('says who asks only when it is not the main agent', () => {
      const first = mount(permission({ agentId: 'agent-1' as never }), 'inline');
      expect(screen.getByRole('heading', { name: 'Run a command · from A subagent' })).toBeTruthy();
      first.view.unmount();
      mount(permission(), 'inline');
      expect(screen.getByRole('heading', { name: 'Run a command' })).toBeTruthy();
      expect(screen.queryByText(/from/)).toBeNull();
    });

    // UX wave U8c-2 (M4 decision 3): the kept folder line says where the call will run, the agent's folder.
    it('the hover placement’s folder line names the agent’s folder after a move', () => {
      const W1 = '/work/the-folder/.claude/worktrees/w1';
      act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(APP, record(APP, { directory: '/work/the-folder', agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } })), recordsVersion: s.recordsVersion + 1 })));
      mount(unflaggedRead, 'hover');
      expect(screen.getByText(`${W1}/src`).getAttribute('title')).toBe(`${W1}/src`);
      expect(screen.queryByText('/work/the-folder')).toBeNull();
    });
  });

  describe('its buttons, from the scopes the request offers', () => {
    it('"Always allow in this project" sends its scope, once for two presses', async () => {
      mount(reapply, 'inline');
      const button = screen.getByRole('button', { name: 'Always allow in this project' });
      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() => expect(answers()).toEqual([{ kind: 'permission', decision: 'allow', scope: 'local_settings' }]));
      await flush();
      expect(answers()).toHaveLength(1);
    });

    it('a request flagged "default to no" binds no allow key and prints no hint on its allow buttons; the buttons still answer', async () => {
      vi.useFakeTimers();
      mount(permission({ defaultToNo: true, suggestions: [] }), 'end');
      expect(answerButtons()).toEqual(['Deny', 'Allow for this session', 'Allow once']);
      for (const name of ['Allow once', 'Allow for this session']) {
        expect(screen.getByRole('button', { name }).textContent).toBe(name);
        expect(screen.getByRole('button', { name }).hasAttribute('aria-keyshortcuts')).toBe(false);
      }
      expect(screen.getByRole('button', { name: 'Deny' }).getAttribute('aria-keyshortcuts')).toBe('Escape');
      expect(bindingsOf('request.allowOnce')).toEqual([]);
      expect(bindingsOf('request.allowLasting')).toEqual([]);
      focusOn(frame());
      graceOver();
      for (const init of [CMD_ENTER, SHIFT_CMD_ENTER, { key: 'Enter', code: 'Enter' }]) keyAt(frame(), init);
      await flush();
      expect(answers()).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
      await flush();
      expect(answers()).toEqual([{ kind: 'permission', decision: 'allow', scope: 'once' }]);
    });
  });

  describe('its keys', () => {
    beforeEach(() => void vi.useFakeTimers());

    it('⌘↩ allows once, ⇧⌘↩ gives the third button’s scope, Esc denies, from a card’s focused article', async () => {
      for (const [init, answer] of [
        [CMD_ENTER, { kind: 'permission', decision: 'allow', scope: 'once' }],
        [SHIFT_CMD_ENTER, { kind: 'permission', decision: 'allow', scope: 'local_settings' }],
        [ESCAPE, { kind: 'permission', decision: 'deny' }],
      ] as const) {
        const { view } = mount(reapply, 'card');
        focusOn(article());
        graceOver();
        expect(keyAt(article(), init).defaultPrevented).toBe(true);
        await flush();
        expect(answers().at(-1)).toEqual(answer);
        view.unmount();
        answeredLeaves();
      }
      expect(answers()).toHaveLength(3);
    });

    it('answers nothing at 399 ms and answers at 400 ms', async () => {
      mount(reapply, 'card');
      focusOn(article());
      act(() => void vi.advanceTimersByTime(KEY_GRACE_MS - 1));
      for (const init of [CMD_ENTER, SHIFT_CMD_ENTER, ESCAPE]) keyAt(article(), init);
      await flush();
      expect(answers()).toEqual([]);
      act(() => void vi.advanceTimersByTime(1));
      keyAt(article(), CMD_ENTER);
      await flush();
      expect(answers()).toEqual([{ kind: 'permission', decision: 'allow', scope: 'once' }]);
    });

    it('Enter and the digits answer nothing', async () => {
      mount(reapply, 'card');
      focusOn(article());
      graceOver();
      for (const init of [{ key: 'Enter', code: 'Enter' }, { key: '1', code: 'Digit1' }, { key: '2', code: 'Digit2' }, { key: '3', code: 'Digit3' }]) keyAt(article(), init);
      await flush();
      expect(answers()).toEqual([]);
    });

    it('no key answers from a button or from the reason box, whose own ⌘↩ sends the deny with its reason', async () => {
      mount(reapply, 'end');
      graceOver();
      for (const name of ['Allow once', 'Deny', 'Always allow in this project']) {
        const button = screen.getByRole('button', { name });
        focusOn(button);
        for (const init of [CMD_ENTER, SHIFT_CMD_ENTER, ESCAPE]) keyAt(button, init);
      }
      await flush();
      expect(answers()).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Deny… with a reason' }));
      const box = screen.getByRole('textbox', { name: 'Reason for denying' });
      fireEvent.change(box, { target: { value: 'not now' } });
      keyAt(box, ESCAPE);
      await flush();
      expect(answers()).toEqual([]);
      fireEvent.keyDown(box, CMD_ENTER);
      await flush();
      expect(answers()).toEqual([{ kind: 'permission', decision: 'deny', message: 'not now' }]);
    });
  });

  // Two prompts queued in one session: a chord held through the first answer must not answer the second, however long it
  // is held; the second answers to a fresh press once its own 400 ms have passed. One answer per press.
  describe('a held chord across two prompts', () => {
    const second = { ...reapply, requestId: 'req-second', toolUseId: 'toolu_second' } as RequestEvent;
    const events = new Map<string | null, SessionEvent>([[reapply.requestId, reapply], [second.requestId, second]]);
    function Queue() {
      const item = useAttention((s) => selectPendingOf(s, APP)[0] ?? null);
      return item === null ? null : <Card event={events.get(item.request.requestId)!} placement="end" item={item} />;
    }
    const list = (items: AttentionItem[]) => act(() => useAttention.getState().applySnapshot(items, TEST_MACHINE));
    const sent = () => fake.invoked('session.answer').map((input) => (input as { requestId: string; answer: unknown }));

    beforeEach(() => void vi.useFakeTimers());

    it.each([
      ['⇧⌘↩', SHIFT_CMD_ENTER, { kind: 'permission', decision: 'allow', scope: 'local_settings' }],
      ['Esc', ESCAPE, { kind: 'permission', decision: 'deny' }],
    ] as const)('%s held at the transcript’s end answers the first prompt and not the second', async (_name, chord, answer) => {
      const [a, b] = [itemFor(reapply, APP), itemFor(second, APP)];
      list([a, b]);
      render(<Pane><Queue /></Pane>);
      focusOn(frame());
      graceOver();
      keyAt(frame(), chord); // the first, fresh press
      await flush();
      expect(sent()).toEqual([{ appSessionId: MAIN_APP, requestId: reapply.requestId, answer, presentedEventId: reapply.id }]);
      list([b]); // the publisher lets the answered item go; the second prompt takes its place
      const owner = frame();
      expect(document.activeElement).toBe(owner); // at the end: the keyboard stays on the row the second prompt opens in
      expect(document.querySelector(`[data-request-card="${b.id}"]`)).not.toBeNull();
      const seen: boolean[] = [];
      const after = (event: KeyboardEvent) => void seen.push(event.defaultPrevented);
      window.addEventListener('keydown', after);
      for (let elapsed = 0; elapsed < 3 * KEY_GRACE_MS; elapsed += 50) {
        act(() => void vi.advanceTimersByTime(50));
        keyAt(owner, { ...chord, repeat: true });
      }
      window.removeEventListener('keydown', after);
      await flush();
      expect(sent()).toHaveLength(1);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every(Boolean)).toBe(true); // every repeat was taken: no other handler acts on it
      owner.dispatchEvent(new KeyboardEvent('keyup', { key: chord.key, code: chord.code, bubbles: true }));
      keyAt(owner, chord); // let go and pressed again
      await flush();
      expect(sent()).toEqual([
        { appSessionId: MAIN_APP, requestId: reapply.requestId, answer, presentedEventId: reapply.id },
        { appSessionId: MAIN_APP, requestId: second.requestId, answer, presentedEventId: second.id },
      ]);
    });
  });
});

describe('card focus owner is its article', () => {
  function Articles() {
    const a = itemFor(reapply, at('app-a'));
    const b = itemFor({ ...reapply, requestId: 'req-b' } as RequestEvent, at('app-b'));
    return (
      <Pane>
        <Card event={reapply} placement="card" item={a} />
        <Card event={{ ...reapply, requestId: 'req-b' } as SessionEvent} placement="card" item={b} />
      </Pane>
    );
  }

  it('⌘↩ and Esc on the focused article answer through the dispatcher, and only that article', async () => {
    vi.useFakeTimers();
    render(<Articles />);
    const [first, second] = screen.getAllByRole('article');
    graceOver();
    focusOn(second);
    keyAt(second, CMD_ENTER);
    await flush();
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: 'app-b', requestId: 'req-b', answer: { kind: 'permission', decision: 'allow', scope: 'once' }, presentedEventId: reapply.id }]);
    focusOn(first);
    keyAt(first, ESCAPE);
    await flush();
    expect(fake.invoked('session.answer').at(-1)).toEqual({ appSessionId: 'app-a', requestId: reapply.requestId, answer: { kind: 'permission', decision: 'deny' }, presentedEventId: reapply.id });
  });
});

// UC-1 (§C, decision 2): the list decides when a card goes. After its answer is delivered the card stands as it was, its
// controls disabled, until its item is no longer in the session's list; it draws no "Answered" line in between.
describe('the card after an answer', () => {
  // A placement as every host draws one: the session's oldest waiting item, from the store
  function Listed({ placement, event }: { placement: Placement; event: SessionEvent }) {
    const item = useAttention((s) => selectPendingOf(s, APP)[0] ?? null);
    return item === null ? null : <Card event={event} placement={placement} item={item} />;
  }
  const list = (items: AttentionItem[]) => act(() => useAttention.getState().applySnapshot(items, TEST_MACHINE));
  const card = () => document.querySelector('[data-request-card]');
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('after a delivered outcome draws no "Answered" text, its controls disabled, and goes when its item leaves the list', async () => {
    const item = itemFor(unflaggedRead, APP);
    list([item]);
    render(<Pane><Listed placement="inline" event={unflaggedRead} /></Pane>);
    fireEvent.click(button('Allow once'));
    await waitFor(() => expect(answers()).toHaveLength(1));
    await act(async () => {});
    expect(screen.queryByText(/Answered/)).toBeNull();
    expect(button('Allow once').disabled).toBe(true);
    expect(button('Deny').disabled).toBe(true);
    list([]);
    expect(card()).toBeNull();
  });

  // A17: an item whose state is delivered (only a machine on an older build still sends one) is drawn nowhere
  it('draws nothing for an item of state delivered, and binds no key', () => {
    const { view } = mount(unflaggedRead, 'card', { state: 'delivered' });
    expect(view.container.querySelector('[data-request-card]')).toBeNull();
    expect(screen.queryByText(/Answered/)).toBeNull();
    expect(bindingsOf('request.accept')).toEqual([]);
    expect(bindingsOf('request.decline')).toEqual([]);
  });
});

// UX wave U1b (Interfaces §G "The delivery"; decision 17): a card's delivery is held by the request, not by the element. A
// row of the transcript's list unmounts when it is scrolled far away, so a card mounted again mid-answer comes back in the
// state it left, and every placement of one item shows one state. Each write is held open by the test (the fake client
// answers `session.answer` only when told).
describe('a card’s delivery, held by the request', () => {
  const held = () => {
    fake = fakeClient({ 'session.events': () => ({ events: [], lastSeq: 0, complete: true }) }); // session.answer held open
    window.maws = fake.client as unknown as PreloadBridge;
  };
  const list = (items: AttentionItem[]) => act(() => useAttention.getState().applySnapshot(items, TEST_MACHINE));
  const inPane = (item: AttentionItem, placement: Placement = 'inline') => render(<Pane><Card event={unflaggedRead} placement={placement} item={item} /></Pane>);
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('a write that fails while its card is unmounted: it comes back with the failure and a Retry that sends the same answer', async () => {
    held();
    const item = itemFor(unflaggedRead, APP);
    list([item]);
    const first = inPane(item);
    fireEvent.click(button('Allow once'));
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(1));
    first.unmount();
    await act(() => fake.fail('session.answer', 'the link is down'));
    inPane(item);
    expect(accessibleDescription(screen.getByText("Couldn't deliver the answer"))).toBe('the link is down'); // board ticket 815: the words' tip
    expect(button('Allow once').disabled).toBe(false); // back to pending
    fireEvent.click(button('Retry'));
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(2));
    await act(() => fake.reply('session.answer', { outcome: 'delivered' }));
    await sentAsItWas('Allow once');
    expect(screen.queryByText("Couldn't deliver the answer")).toBeNull();
    expect(answers()).toEqual([
      { kind: 'permission', decision: 'allow', scope: 'once' },
      { kind: 'permission', decision: 'allow', scope: 'once' },
    ]);
  });

  // the xhigh panel (scalpel-1#1): the failure's words take Tab for their tip; Esc there closes the tip, as Esc on any
  // focused tip owner does, and only the next Esc denies
  it('Esc on the failure’s focused words closes their tip and denies nothing; the next Esc denies', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    held();
    const item = itemFor(unflaggedRead, APP);
    list([item]);
    const first = inPane(item);
    fireEvent.click(button('Allow once'));
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(1));
    first.unmount();
    await act(() => fake.fail('session.answer', 'the link is down'));
    inPane(item, 'card'); // a card whose keys answer
    graceOver();
    const words = screen.getByText("Couldn't deliver the answer");
    focusOn(words);
    expect(screen.getByRole('tooltip').textContent).toBe('the link is down');
    keyAt(words, ESCAPE);
    await flush();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(answers()).toEqual([{ kind: 'permission', decision: 'allow', scope: 'once' }]);
    keyAt(words, ESCAPE);
    await flush();
    expect(answers().at(-1)).toEqual({ kind: 'permission', decision: 'deny' });
  });

  it('answered elsewhere while its card is unmounted: the two seconds pass with no card, and it comes back closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    outcome = 'not_pending';
    const item = itemFor(unflaggedRead, APP);
    list([item]);
    const first = inPane(item);
    fireEvent.click(button('Deny'));
    expect(await screen.findByText('That request is no longer waiting')).toBeTruthy();
    first.unmount();
    act(() => void vi.advanceTimersByTime(2_000));
    const again = inPane(item);
    expect(again.container.querySelector('[data-request-card]')).toBeNull();
    expect(answers()).toHaveLength(1);
  });

  it('two placements of one item show one state: in flight, failed, and sent', async () => {
    held();
    const item = itemFor(unflaggedRead, APP);
    list([item]);
    render(
      <>
        <Pane><Card event={unflaggedRead} placement="inline" item={item} /></Pane>
        <Pane index={1}><Card event={unflaggedRead} placement="card" item={item} /></Pane>
      </>,
    );
    const cards = () => [...document.querySelectorAll<HTMLElement>('[data-request-card]')];
    const allow = () => screen.getAllByRole('button', { name: 'Allow once' }) as HTMLButtonElement[];
    fireEvent.click(allow()[0]!);
    await waitFor(() => expect(cards().map((c) => c.getAttribute('aria-busy'))).toEqual(['true', 'true']));
    await act(() => fake.fail('session.answer', 'the link is down'));
    expect(screen.getAllByText("Couldn't deliver the answer")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[1]!);
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(2));
    await act(() => fake.reply('session.answer', { outcome: 'delivered' }));
    await waitFor(() => expect(allow().map((b) => b.disabled)).toEqual([true, true]));
    expect(screen.queryByText("Couldn't deliver the answer")).toBeNull();
  });
});

describe('a card whose item changes starts over (C5 renders the slot unkeyed)', () => {
  const inArticle = (event: RequestEvent) => (
    <Pane>
      <Card event={event} placement="card" item={itemFor(event, APP)} />
    </Pane>
  );

  it('the next request in the same card inherits neither the delivery nor the keys’ 400 ms', async () => {
    vi.useFakeTimers();
    const view = render(inArticle(reapply));
    focusOn(article());
    graceOver();
    view.rerender(inArticle({ ...reapply, requestId: 'req-next' } as RequestEvent));
    keyAt(article(), CMD_ENTER); // the next prompt has just appeared: its keys wait their own 400 ms
    await flush();
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    await flush();
    expect((screen.getByRole('button', { name: 'Deny' }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(inArticle({ ...reapply, requestId: 'req-third' } as RequestEvent));
    expect((screen.getByRole('button', { name: 'Allow once' }) as HTMLButtonElement).disabled).toBe(false); // the next one inherits no sent state
    expect((screen.getByRole('button', { name: 'Deny' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

// UX wave U1a §F (A12): a plan's primary button names the mode the session will be in after the allow, and, where the
// session is MAWS's own on this Mac and its engine host has this build's wire, a menu of the other modes an allow may
// name. Under a host of another build, or none, the card is today's: "Implement" with no menu, and no answer naming a
// mode ever leaves the window.
describe("a plan's next mode", () => {
  const otherWire = hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' });
  const inPlan = (appSessionId: typeof APP, prePlanMode: 'default' | 'acceptEdits' | 'auto' | null, machine = TEST_MACHINE) =>
    useSessions.getState().applyStatus({ appSessionId, status: { ...status(appSessionId), permissionMode: { requested: 'plan', effective: 'plan', refusal: null }, prePlanMode } }, machine);
  const caret = () => screen.queryByRole('button', { name: 'More implement options' });
  beforeEach(() => {
    useHosts.setState({ supervisor: hostStatus() });
    resetRemoteLaneBStore();
  });
  afterEach(() => useHosts.setState({ supervisor: null }));

  it('Enter on a plan with a mode menu sends the button’s answer, naming no mode', async () => {
    inPlan(APP, 'auto');
    mount(plan, 'end');
    expect(screen.getByRole('button', { name: 'Implement · Auto' })).toBeTruthy();
    expect(caret()).not.toBeNull();
    focusOn(frame());
    await press('{Enter}');
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'implement', feedback: null }]));
  });

  it('under an engine host of another wire is today’s card: "Implement", no menu, today’s answer', async () => {
    useHosts.setState({ supervisor: otherWire });
    inPlan(APP, 'acceptEdits');
    mount(plan, 'end');
    expect(caret()).toBeNull();
    expect(screen.queryByRole('button', { name: /^Implement · / })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Implement' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'implement', feedback: null }]));
  });

  it('on a session a machine too old to apply a mode runs names the mode its status gives, offers no menu and sends no mode', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    inPlan(REMOTE, 'acceptEdits', OTHER_MACHINE);
    render(
      <Pane>
        <Card event={{ ...plan, id: 'app-remote:L1:9:0' as RequestEvent['id'] }} placement="card" item={itemFor(plan, REMOTE)} />
      </Pane>,
    );
    expect(caret()).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Implement · Accept edits' }));
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'implement', feedback: null }]));
  });

  // RW10 G10: this Mac's engine host has no say in it, whatever its build
  it('on a session another machine runs offers that machine’s menu and sends the mode chosen; who may only approve gets neither it nor the clearing answer', async () => {
    onTestFinished(leaveRl2);
    useHosts.setState({ supervisor: otherWire });
    const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    overRl2(REMOTE, { capabilities: [RUN_ACTS_CAPABILITY] });
    inPlan(REMOTE, 'acceptEdits', OTHER_MACHINE);
    render(
      <Pane>
        <Card event={{ ...plan, id: 'app-remote:L1:9:0' as RequestEvent['id'] }} placement="card" item={itemFor(plan, REMOTE)} />
      </Pane>,
    );
    const owned = (mine: boolean) => act(() => useSessions.setState((s) => ({ listed: new Map(s.listed).set(REMOTE, { ...s.listed.get(REMOTE)!, mine }) })));
    const clearing = () => screen.getByRole('button', { name: 'Clear context and implement' }).getAttribute('aria-disabled') === 'true';
    owned(false);
    expect(caret()).toBeNull();
    expect(clearing()).toBe(true);
    owned(true);
    expect(clearing()).toBe(false);
    const user = userEvent.setup();
    await user.click(caret()!);
    await user.click(screen.getAllByRole('menuitem')[0]);
    await waitFor(() => expect(answers()).toEqual([{ kind: 'plan', outcome: 'implement', feedback: null, mode: 'default' }]));
  });
});

// RW1 delayed approval: on a lane B session another machine runs, the answer names the exact `*.requested` event the
// person was shown (`presentedEventId`), so main can refuse it on a replacement that reuses the request id and the input.
// A Retry keeps the event its answer was given on, whatever the card shows since; a card with no usable event sends
// nothing.
describe('a remote answer names the request it was given on', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
  const shown = { ...unflaggedRead, id: 'app-remote:L1:7:0' as RequestEvent['id'] } as RequestEvent;
  const replacement = { ...unflaggedRead, id: 'app-remote:L2:3:0' as RequestEvent['id'] } as RequestEvent;
  const presented = () => fake.invoked('session.answer').map((input) => (input as { presentedEventId?: unknown }).presentedEventId);
  const draw = (event: RequestEvent, item: AttentionItem) => (
    <Pane>
      <Card event={event} placement="card" item={item} />
    </Pane>
  );
  beforeEach(() => {
    resetRemoteLaneBStore();
    applyRemoteSession(remoteSessionState(REMOTE));
  });

  it.each([false, true])('opens Edit prompt on a late success after the request left, unless another edit began (%s)', async (editing) => {
    const b = builder();
    b.turn('u-1', 'fix the build');
    fake = fakeClient({ 'session.events': () => ({ events: b.events, lastSeq: b.events.length, complete: true }) });
    window.maws = fake.client as unknown as PreloadBridge;
    const dialog = { ...refusal, id: shown.id } as RequestEvent;
    const item = itemFor(dialog, REMOTE);
    const feed = (items: AttentionItem[]) => act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: false }));
    feed([item]);
    const view = render(draw(dialog, item));
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    await flush();
    expect(answers()).toEqual([{ kind: 'dialog', behavior: 'completed', result: 'edit_prompt' }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(ANSWER_CONFIRM_MS); });
    vi.useRealTimers();
    expect(useAttention.getState().deliveries.get(item.id)?.phase).toBe('unconfirmed');
    expect(useComposerStore.getState().inlineEdits.has(REMOTE)).toBe(false);
    feed([]);
    view.unmount();
    b.end(['u-1']);
    b.turn('u-2', 'an intervening turn');
    await act(() => useTranscriptStore.getState().attach(REMOTE, ipcSource(REMOTE)));
    if (editing) setInlineEdit(REMOTE, { kind: 'edit', messageUuid: uuid('u-1'), seenCursor: uuid('u-1'), text: 'my new draft', images: [], bodies: {}, form: null });
    await act(() => fake.reply('session.answer', { outcome: 'delivered' }));
    expect(useComposerStore.getState().inlineEdits.get(REMOTE)).toMatchObject({ messageUuid: 'u-1', text: editing ? 'my new draft' : 'fix the build' });
    expect(newerTurnSince(REMOTE)).toBe('u-2'); // Send must confirm before rewinding past this turn
    act(() => useTranscriptStore.getState().detach(REMOTE));
  });

  it('a Retry sends the event it was given on, never the replacement the card shows since; a new answer names the replacement', async () => {
    outcome = 'write_failed';
    const item = itemFor(shown, REMOTE);
    const view = render(draw(shown, item));
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(await screen.findByText("Couldn't deliver the answer")).toBeTruthy();
    view.rerender(draw(replacement, { ...item })); // the same request id, the same input, a new event
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(2));
    expect(await screen.findByText("Couldn't deliver the answer")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(3));
    expect(presented()).toEqual(['app-remote:L1:7:0', 'app-remote:L1:7:0', 'app-remote:L2:3:0']);
  });

  // RW1 review: the card reads its request from the store (`attention.request`), keyed by an id the replacement reuses
  describe('under an id a replacement reuses', () => {
    const feed = (...items: AttentionItem[]) => act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: false }));
    const read = (event: RequestEvent) =>
      act(async () => {
        await fake.reply('attention.request', { event });
      });
    const fetched = (item: AttentionItem) => (
      <Pane>
        <article tabIndex={0} aria-label="article">
          <RequestCard item={item} request={null} placement="card" paneIndex={0} />
        </article>
      </Pane>
    );
    const later = (item: AttentionItem): AttentionItem => ({ ...item, createdAt: '2026-12-21T09:05:00.000Z', stateChangedAt: '2026-12-21T09:05:00.000Z' });
    const allowOnce = () => screen.getByRole('button', { name: 'Allow once' }) as HTMLButtonElement;

    it('the replacement draws and answers its own event, with no Retry of the old answer left on it', async () => {
      outcome = 'write_failed';
      const item = itemFor(shown, REMOTE);
      feed(item);
      const view = render(fetched(item));
      await read(shown);
      fireEvent.click(allowOnce());
      expect(await screen.findByText("Couldn't deliver the answer")).toBeTruthy();
      const next = later(item);
      feed(next); // the same id, request id and input; never said empty
      view.rerender(fetched(next));
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      await read(replacement);
      expect(fake.invoked('attention.request')).toHaveLength(2);
      outcome = 'delivered';
      fireEvent.click(allowOnce());
      await sentAsItWas('Allow once');
      expect(presented()).toEqual(['app-remote:L1:7:0', 'app-remote:L2:3:0']);
    });

    it('an answer main could not confirm: said so, no Retry, nothing sent again; the new prompt stands and is answered', async () => {
      fake = fakeClient({ 'session.events': () => ({ events: [], lastSeq: 0, complete: true }) });
      window.maws = fake.client as unknown as PreloadBridge;
      const item = itemFor(shown, REMOTE);
      feed(item);
      const view = render(fetched(item));
      await read(shown);
      fireEvent.click(allowOnce());
      await act(() => fake.fail('session.answer', 'Not confirmed: the link dropped before the host said', 'host_unavailable', { refusal: 'answer-unconfirmed' }));
      expect(screen.getByRole('alert').textContent).toContain('Couldn’t confirm the answer');
      expect(screen.getByRole('alert').textContent).toContain('Check the session before you answer again');
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(allowOnce().disabled).toBe(true);
      fireEvent.click(allowOnce());
      expect(fake.invoked('session.answer')).toHaveLength(1);
      expect(useAttention.getState().bySession.get(REMOTE)).toEqual([item]); // the prompt is not cleared on the store's word
      const next = later(item);
      feed(next);
      view.rerender(fetched(next));
      await read(replacement);
      expect(screen.queryByText('Couldn’t confirm the answer')).toBeNull();
      fireEvent.click(allowOnce());
      await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(2));
      expect(presented()).toEqual(['app-remote:L1:7:0', 'app-remote:L2:3:0']);
    });
  });

  // The host sent the same request again under a new event id, and the outcome that comes past the card's bound
  describe('answered against another machine', () => {
    const item = itemFor(shown, REMOTE);
    const allowOnce = () => screen.getByRole('button', { name: 'Allow once' }) as HTMLButtonElement;
    const open = async () => {
      fake = fakeClient({ 'session.events': () => ({ events: [], lastSeq: 0, complete: true }) });
      window.maws = fake.client as unknown as PreloadBridge;
      act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [item], greyed: false }));
      render(
        <Pane>
          <RequestCard item={item} request={null} placement="card" paneIndex={0} />
        </Pane>,
      );
      await act(async () => {
        await fake.reply('attention.request', { event: shown });
      });
    };

    it('a request sent again is read again: the notice asks for a review, no Retry, and the next press names the new event', async () => {
      await open();
      fireEvent.click(allowOnce());
      await act(() => fake.fail('session.answer', 'Not answered: the request changed on mini.', 'internal', { refusal: 'request-changed' }));
      expect(screen.getByRole('alert').textContent).toContain('The request changed');
      expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull(); // the old event is drawn no more
      await act(async () => {
        await fake.reply('attention.request', { event: { ...shown, id: 'app-remote:L1:42:0' } });
      });
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(fake.invoked('session.answer')).toHaveLength(1);
      expect(allowOnce().disabled).toBe(false);
      fireEvent.click(allowOnce());
      await waitFor(() => expect(presented()).toEqual(['app-remote:L1:7:0', 'app-remote:L1:42:0']));
    });
  });
});
