// E1 M4: the Question sheet on screen (E1 execution document, M4's "What it proves"): one section per question with the
// control its modality names; Other, Decide for me and Skip exclusive; Submit held back only by a half-answered
// question and naming how many it skips; Submit through `maws.ask.answer`, the next ask or the resting state after it;
// `write_failed` keeps the drafts and offers Retry; a restored tab reads the host's table (the reload path); an answered
// capsule reopens read-only with nothing to submit, with no read at all; a cancelled ask says the session ended.
// P2-C3: a choice's previews in a pane that follows the focused option; a note beside any answer, shown read-only too.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, RequestId, ToolUseId } from '@shared/graph/ids';
import type { PendingAsk } from '@shared/maws/ask';
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client';
import { project, record, remoteRow } from '../../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { heardRefusal, resetRemoteSurfaces } from '../../../artifacts/remote-surfaces';
import { useMachines } from '../../../stores/machines';
import type { PanelToolContext } from '../../../panel/tool';
import { useSessions } from '../../../stores/sessions';
import type { AskRowData } from '../../../transcript';
import { ASK_SHEET_TOOL_ID } from '@shared/maws/panes';
import { registerPanelTool } from '../../../panel/host';
import { surfaceTabs } from '../../../panel/surface-model';
import { useLayout } from '../../../stores/layout';
import { A as SHOWN, probeTool, resetPanelStores } from '../../../test-support/panel';
import { accessibleDescription } from '../../../test-support/accessible-text';
import { mawsTranscriptActionsOver, type AskSheetParams } from '../actions';
import { askSheetTool } from './AskSheetTool';
import { connectAsks } from './connect';
import { HoverAsk } from './HoverAsk';
import { applyAskEvents, askSheet, resetAskSheets } from './store';

const holder: { client: FakeClient['client'] | null } = { client: null };
vi.mock('../../../ipc/client', async () => ({
  ipc: {
    localMachine: (await import('../../../../../../test/support/machine')).TEST_MACHINE,
    invoke: (...args: Parameters<FakeClient['client']['invoke']>) => (holder.client!.invoke as unknown as (...a: unknown[]) => unknown)(...args),
    on: (...args: Parameters<FakeClient['client']['on']>) => holder.client!.on(...args),
    onSessionEvents: (...args: Parameters<FakeClient['client']['onSessionEvents']>) => holder.client!.onSessionEvents(...args),
  },
}));

// The preview pane's markdown, as text (the real renderer is a lazy chunk; e2e/maws-tools.spec.ts draws it for real).
vi.mock('../../../transcript', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div>,
}));

const A = 'app-a' as AppSessionId;
const QUESTIONS: AskQuestion[] = [
  { id: 'q1', question: 'Which colour?', header: 'Colour', modality: 'choice', options: [{ label: 'Red' }, { label: 'Green', description: 'The calm one' }, { label: 'Blue' }] },
  { id: 'q2', question: 'Which days?', modality: 'choice', multi: true, options: [{ label: 'Mon' }, { label: 'Tue' }, { label: 'Wed' }] },
  { id: 'q3', question: 'What should the title be?', modality: 'text', placeholder: 'A short title' },
  { id: 'q4', question: 'Which folder holds the assets?', modality: 'folder' },
  { id: 'q5', question: 'Which repository is this for?', modality: 'repository' },
];
const ASK: PendingAsk = {
  askId: 'toolu_a', toolUseId: 'toolu_a' as ToolUseId, requestId: 'r1' as RequestId, blocking: true, title: 'Setup', context: 'I need a few details before I start.', questions: QUESTIONS, openedAt: '2026-10-06T00:00:00.000Z',
};

let fake: FakeClient;
let titles: (string | null)[];

function ctx(over: Partial<PanelToolContext> = {}): PanelToolContext {
  return {
    appSessionId: A, session: record(A, { directory: '/work/app-a' }), status: null, pinned: false, visible: true, focusRequest: 0,
    setTitle: (suffix) => titles.push(suffix), close: () => {}, openTool: (() => '') as never, editorHost: { surface: 'panel', tabId: 'ask:test' }, ...over,
  };
}

function mount(params?: AskSheetParams, over: Partial<PanelToolContext> = {}) {
  const state = askSheetTool.createState({ appSessionId: A, session: record(A), instanceId: 'ask-sheet:t', params: params as AskSheetParams });
  const Body = askSheetTool.render;
  return render(<Body state={state} ctx={ctx(over)} />);
}

const section = (id: string) => document.querySelector<HTMLElement>(`[data-question-id="${id}"]`)!;
const submitButton = () => screen.getByRole('button', { name: /^Submit/ });
// Greyed with a reason: drawn aria-disabled, still in the Tab order, its reason its description (board ticket 815). A
// control one answer in flight holds back is `disabled`.
const greyed = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true' && !(button as HTMLButtonElement).disabled;

async function mountWithAsk(asks: PendingAsk[] = [ASK]) {
  mount({ askId: asks[0]?.askId });
  await fake.reply('maws.asks.list', { asks });
}

beforeEach(() => {
  resetAskSheets();
  titles = [];
  fake = fakeClient();
  holder.client = fake.client;
  useSessions.setState({ projects: new Map([['p1', project('maws', 0, { directory: '/Users/me/maws' })], ['p2', project('site', 1, { directory: '/Users/me/site' })]]) as never, projectsVersion: 99 });
});
afterEach(() => {
  cleanup();
  resetAskSheets();
});

describe('the sections', () => {
  it('one section per question, with the control its modality names', async () => {
    await mountWithAsk();
    expect(screen.getByRole('heading', { name: 'Setup' })).toBeTruthy();
    expect(screen.getByText('I need a few details before I start.')).toBeTruthy();
    expect(document.querySelectorAll('[data-question-id]')).toHaveLength(5);
    expect(titles.at(-1)).toBe('Setup');

    const colour = section('q1');
    expect(within(colour).getByText('Colour')).toBeTruthy();
    expect(within(colour).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Red', 'Green', 'Blue', 'Other…']);
    expect(within(colour).getByText('The calm one')).toBeTruthy();
    expect(within(section('q2')).getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['Mon', 'Tue', 'Wed', 'Other…']);
    expect(within(section('q3')).getByRole('textbox', { name: 'What should the title be?' }).getAttribute('placeholder')).toBe('A short title');
    expect(within(section('q4')).getByRole('button', { name: 'Choose folder…' })).toBeTruthy();
    expect(within(section('q5')).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['maws', 'site']);
    for (const id of ['q1', 'q2', 'q3', 'q4', 'q5']) {
      expect(within(section(id)).getByRole('button', { name: 'Decide for me' }).getAttribute('aria-pressed')).toBe('false');
      expect(within(section(id)).getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('a choice without allowOther has no Other row', async () => {
    await mountWithAsk([{ ...ASK, questions: [{ id: 'q1', question: 'Proceed?', modality: 'choice', allowOther: false, options: [{ label: 'Yes' }, { label: 'No' }] }] }]);
    expect(within(section('q1')).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Yes', 'No']);
  });

  it('Other, Decide for me and Skip exclude each other and the answer', async () => {
    await mountWithAsk();
    const colour = section('q1');
    fireEvent.click(within(colour).getByRole('radio', { name: 'Red' }));
    fireEvent.click(within(colour).getByRole('radio', { name: 'Other…' }));
    const other = within(colour).getByRole('textbox', { name: 'Other answer to Which colour?' });
    expect(within(colour).getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.change(other, { target: { value: 'Teal' } });

    const decide = within(colour).getByRole('button', { name: 'Decide for me' });
    const skip = within(colour).getByRole('button', { name: 'Skip' });
    fireEvent.click(decide);
    expect(decide.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(skip);
    expect(skip.getAttribute('aria-pressed')).toBe('true');
    expect(decide.getAttribute('aria-pressed')).toBe('false');
    // answering again turns the toggle off
    fireEvent.click(within(colour).getByRole('radio', { name: 'Blue' }));
    expect(skip.getAttribute('aria-pressed')).toBe('false');
    expect(within(colour).queryByRole('textbox')).toBeNull();
  });

  it('the folder question asks main’s native picker from the session’s directory and lists what came back', async () => {
    const picks = fakeClient({ 'maws.asks.list': { asks: [ASK] }, 'layout.pickFiles': { files: [{ path: '/work/app-a/assets', name: 'assets', bytes: 0, mediaType: 'inode/directory', data: null }] } });
    holder.client = picks.client;
    mount({ askId: ASK.askId });
    await screen.findByRole('heading', { name: 'Setup' });
    fireEvent.click(within(section('q4')).getByRole('button', { name: 'Choose folder…' }));
    expect(picks.invoked('layout.pickFiles')).toEqual([{ kind: 'directory', directory: '/work/app-a', multiple: false, pathsOnly: true }]); // E11: the sheet keeps paths only
    await within(section('q4')).findByText('/work/app-a/assets');
    fireEvent.click(within(section('q4')).getByRole('button', { name: 'Remove /work/app-a/assets' }));
    expect(within(section('q4')).queryByText('/work/app-a/assets')).toBeNull();
  });
});

// The word cut (T299): a wait is never blank; the hover card's question loads behind the app's quiet spinner
describe('the hover card while its question loads', () => {
  it('shows nothing for half a second, then a spinner named by the wait’s words, then the question', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      render(<HoverAsk appSessionId={A} askId={ASK.askId} />);
      expect(screen.queryByText('Loading the question…')).toBeNull();
      expect(screen.queryByRole('progressbar')).toBeNull();
      act(() => void vi.advanceTimersByTime(500));
      expect(screen.getByRole('progressbar', { name: 'Loading the question…' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
    await fake.reply('maws.asks.list', { asks: [ASK] });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(document.querySelectorAll('[data-question-id]')).toHaveLength(5);
  });
});

describe('editing the same ask in the hover and the sheet', () => {
  it.each([
    ['hover', 'q1', 'radio'], ['sheet', 'q1', 'radio'],
    ['hover', 'q2', 'checkbox'], ['sheet', 'q2', 'checkbox'],
  ] as const)('keeps Other focus in the initiating %s surface for %s, while sharing its draft', async (origin, questionId, role) => {
    const state = askSheetTool.createState({ appSessionId: A, session: record(A), instanceId: 'ask-sheet:shared', params: { askId: ASK.askId } });
    const Sheet = askSheetTool.render;
    render(<>
      <div data-testid="hover"><HoverAsk appSessionId={A} askId={ASK.askId} /></div>
      <div data-testid="sheet"><Sheet state={state} ctx={ctx()} /></div>
    </>);
    await fake.reply('maws.asks.list', { asks: [ASK] });
    const local = screen.getByTestId(origin).querySelector<HTMLElement>(`[data-question-id="${questionId}"]`)!;
    const peer = screen.getByTestId(origin === 'hover' ? 'sheet' : 'hover').querySelector<HTMLElement>(`[data-question-id="${questionId}"]`)!;
    const user = userEvent.setup();
    const chooseOther = async () => {
      await user.click(within(local).getByRole(role, { name: 'Other…' }));
      expect(document.activeElement).toBe(within(local).getByRole('textbox'));
      expect(within(peer).getByRole(role, { name: 'Other…' }).getAttribute('aria-checked')).toBe('true');
    };
    await chooseOther();
    await user.type(within(local).getByRole('textbox'), 'A custom answer');
    expect((within(peer).getByRole('textbox') as HTMLInputElement).value).toBe('A custom answer');
    // Toggling the shared choice from the peer must not leave a stale focus claim on either surface.
    if (role === 'radio') await user.click(within(peer).getByRole('radio', { name: 'Blue' }));
    else await user.click(within(peer).getByRole('checkbox', { name: 'Other…' }));
    await chooseOther();
    expect((within(peer).getByRole('textbox') as HTMLInputElement).value).toBe('');
  });
});

// The word cut: a blocking ask has no line under its title (T276); one the agent keeps working through reads as its
// capsule does (T277, the transcript's `ASK.state.asked`); the resting state is its words alone (T292).
describe('the line under an ask’s title, and the resting state', () => {
  const statusUnderTitle = () => document.querySelector('[data-ask-sheet] header [role="status"]');

  it('a blocking ask has none', async () => {
    await mountWithAsk();
    expect(await screen.findByRole('heading', { name: 'Setup' })).toBeTruthy();
    expect(statusUnderTitle()).toBeNull();
    expect(document.body.textContent).not.toContain('The agent is waiting for these answers.');
  });

  it('an ask the agent works through reads as its capsule does', async () => {
    await mountWithAsk([{ ...ASK, blocking: false }]);
    expect(await screen.findByRole('heading', { name: 'Setup' })).toBeTruthy();
    expect(statusUnderTitle()?.textContent).toBe('Asked, answer when ready');
  });

  it('with no ask open, the panel says only that there are no open questions', async () => {
    mount(undefined);
    await fake.reply('maws.asks.list', { asks: [] });
    const rest = await screen.findByText('No open questions');
    expect(rest.parentElement!.textContent).toBe('No open questions');
  });
});

describe('Submit', () => {
  it('counts only intentional skips, and waits while an Other answer is blank', async () => {
    await mountWithAsk();
    expect(submitButton().textContent).toBe('Submit');
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Other…' }));
    expect(greyed(submitButton())).toBe(true);
    expect(accessibleDescription(submitButton())).toBe('Type your Other answer, or clear Other');
    fireEvent.click(submitButton()); // swallowed
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
    fireEvent.change(within(section('q1')).getByRole('textbox'), { target: { value: 'Teal' } });
    expect(greyed(submitButton())).toBe(false);
    expect((submitButton() as HTMLButtonElement).disabled).toBe(false);
    expect(submitButton().textContent).toBe('Submit');
    fireEvent.click(within(section('q3')).getByRole('button', { name: 'Skip' }));
    expect(submitButton().textContent).toBe('Submit · 1 skipped');
    fireEvent.click(within(section('q3')).getByRole('button', { name: 'Skip' }));
    expect(submitButton().textContent).toBe('Submit');
  });

  it('sends the answers through maws.ask.answer, then shows the resting state', async () => {
    await mountWithAsk();
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Blue' }));
    fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Mon' }));
    fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Wed' }));
    fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Other…' }));
    fireEvent.change(within(section('q2')).getByRole('textbox'), { target: { value: 'Fri' } });
    fireEvent.click(within(section('q3')).getByRole('button', { name: 'Skip' }));
    fireEvent.click(within(section('q5')).getByRole('button', { name: 'Decide for me' }));
    fireEvent.click(within(section('q4')).getByRole('button', { name: 'Skip' }));
    fireEvent.click(submitButton());
    // the word cut (N164): Submit keeps its words while the answers go, a quiet spinner beside them named by the wait
    expect((submitButton() as HTMLButtonElement).disabled).toBe(true);
    expect(submitButton().getAttribute('aria-busy')).toBe('true');
    expect(within(submitButton()).getByText('Submit · 2 skipped')).toBeTruthy();
    expect(await within(submitButton()).findByRole('progressbar', { name: 'Sending…' })).toBeTruthy();
    expect((within(section('q1')).getByRole('radio', { name: 'Red' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fake.invoked('maws.ask.answer')).toEqual([{
      appSessionId: A, askId: 'toolu_a', answers: [
        { id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] },
        { id: 'q2', question: 'Which days?', status: 'answered', value: ['Mon', 'Wed'], otherText: 'Fri' },
        { id: 'q3', question: 'What should the title be?', status: 'skipped' },
        { id: 'q4', question: 'Which folder holds the assets?', status: 'skipped' },
        { id: 'q5', question: 'Which repository is this for?', status: 'decide_for_me' },
      ],
    }]);
    await fake.reply('maws.ask.answer', { outcome: 'delivered' });
    expect(await screen.findByText('No open questions')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull();
  });

  it('the in-place form keeps Submit’s words while its answers go too', async () => {
    render(<HoverAsk appSessionId={A} askId={ASK.askId} />);
    await fake.reply('maws.asks.list', { asks: [ASK] });
    for (const id of ['q1', 'q2', 'q3', 'q4', 'q5']) fireEvent.click(within(section(id)).getByRole('button', { name: 'Decide for me' }));
    fireEvent.click(submitButton());
    expect((submitButton() as HTMLButtonElement).disabled).toBe(true);
    expect(within(submitButton()).getByText('Submit')).toBeTruthy();
    expect(await within(submitButton()).findByRole('progressbar', { name: 'Sending…' })).toBeTruthy();
  });

  it('write_failed keeps the drafts and offers Retry', async () => {
    await mountWithAsk();
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Green' }));
    fireEvent.click(submitButton());
    await fake.reply('maws.ask.answer', { outcome: 'write_failed' });
    expect(await screen.findByText("Couldn't deliver the answers")).toBeTruthy();
    expect(within(section('q1')).getByRole('radio', { name: 'Green' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(fake.invoked('maws.ask.answer')).toHaveLength(2);
    await fake.reply('maws.ask.answer', { outcome: 'delivered' });
    expect(await screen.findByText('No open questions')).toBeTruthy();
  });

  it('Retry waits, as Submit does, while a question is half answered', async () => {
    await mountWithAsk();
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Green' }));
    fireEvent.click(submitButton());
    await fake.reply('maws.ask.answer', { outcome: 'write_failed' });
    await screen.findByText("Couldn't deliver the answers");
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Other…' }));
    const retry = screen.getByRole('button', { name: 'Retry' }) as HTMLButtonElement;
    expect(greyed(retry)).toBe(true);
    expect(accessibleDescription(retry)).toBe('Type your Other answer, or clear Other');
    fireEvent.click(retry);
    expect(fake.invoked('maws.ask.answer')).toHaveLength(1);
  });

  it('while one ask’s answers are on their way, no other ask can be submitted', async () => {
    await mountWithAsk([ASK, { ...ASK, askId: 'toolu_b', title: 'Deploy', questions: [{ id: 'q1', question: 'Ship now?', modality: 'text' }] }]);
    fireEvent.click(submitButton());
    fireEvent.click(within(screen.getByRole('navigation', { name: '2 open asks' })).getByRole('button', { name: 'Deploy' }));
    expect((submitButton() as HTMLButtonElement).disabled).toBe(true);
    await fake.reply('maws.ask.answer', { outcome: 'delivered' });
    await waitFor(() => expect((submitButton() as HTMLButtonElement).disabled).toBe(false));
  });

  it('not_pending says the ask was answered elsewhere and moves on', async () => {
    await mountWithAsk();
    fireEvent.click(submitButton());
    await fake.reply('maws.ask.answer', { outcome: 'not_pending' });
    expect(await screen.findByText('Already answered elsewhere')).toBeTruthy();
    expect(screen.getByText('No open questions')).toBeTruthy();
  });
});

// UX wave U1a (Interfaces §E; A18, A10): Dismiss in the form's foot sends one answer with every question skipped,
// whatever the drafts hold; a double-click on a single-choice option picks it, and submits when the form is then complete
describe('Dismiss and the double-click', () => {
  const ONE_CHOICE: PendingAsk = { ...ASK, questions: [QUESTIONS[0]!] };
  const allSkipped = QUESTIONS.map((question) => ({ id: question.id, question: question.question, status: 'skipped' }));

  it('Dismiss sends one answer with every question skipped, a half-typed Other and the picks ignored', async () => {
    await mountWithAsk();
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Red' }));
    fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Other…' })); // half answered: Submit waits
    expect(greyed(submitButton())).toBe(true);
    const dismiss = screen.getByRole('button', { name: 'Dismiss' }) as HTMLButtonElement;
    expect(dismiss.disabled).toBe(false);
    fireEvent.click(dismiss);
    expect(fake.invoked('maws.ask.answer')).toEqual([{ appSessionId: A, askId: 'toolu_a', answers: allSkipped }]);
    expect(dismiss.disabled).toBe(true); // one answer in flight
    fireEvent.click(dismiss);
    expect(fake.invoked('maws.ask.answer')).toHaveLength(1);
    await fake.reply('maws.ask.answer', { outcome: 'delivered' });
    expect(await screen.findByText('No open questions')).toBeTruthy();
  });

  // The review of M2 (I1): a refused Dismiss is retried as a Dismiss, by its own rule (the drafts ignored), on both forms
  const retried = async (form: 'sheet' | 'hover', setUp: () => void, refuse: () => Promise<void>) => {
    if (form === 'sheet') await mountWithAsk();
    else {
      render(<HoverAsk appSessionId={A} askId={ASK.askId} />);
      await fake.reply('maws.asks.list', { asks: [ASK] });
    }
    setUp();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await refuse();
    expect(await screen.findByText("Couldn't deliver the answers")).toBeTruthy();
    const retry = screen.getByRole('button', { name: 'Retry' }) as HTMLButtonElement;
    expect(retry.disabled).toBe(false);
    fireEvent.click(retry);
    expect(fake.invoked('maws.ask.answer')).toEqual([{ appSessionId: A, askId: 'toolu_a', answers: allSkipped }, { appSessionId: A, askId: 'toolu_a', answers: allSkipped }]);
  };
  const pickRed = () => fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Red' }));
  const halfOther = () => fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Other…' }));
  const writeFailed = () => fake.reply('maws.ask.answer', { outcome: 'write_failed' });
  const ipcFailed = () => fake.fail('maws.ask.answer', 'the engine host is gone');
  it.each([
    ['sheet', 'a pick held', pickRed, writeFailed], ['sheet', 'a half-typed Other', halfOther, ipcFailed],
    ['hover', 'a pick held', pickRed, ipcFailed], ['hover', 'a half-typed Other', halfOther, writeFailed],
  ] as const)('in the %s, Retry after a refused Dismiss with %s dismisses again', async (form, _held, setUp, refuse) => {
    await retried(form, setUp, refuse);
  });

  it('the in-place form has the same Dismiss', async () => {
    render(<HoverAsk appSessionId={A} askId={ASK.askId} />);
    await fake.reply('maws.asks.list', { asks: [ASK] });
    fireEvent.change(within(section('q3')).getByRole('textbox'), { target: { value: 'Half a title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(fake.invoked('maws.ask.answer')).toEqual([{ appSessionId: A, askId: 'toolu_a', answers: allSkipped }]);
  });

  it('a double-click that completes the form submits it once', async () => {
    await mountWithAsk([ONE_CHOICE]);
    await userEvent.setup().dblClick(within(section('q1')).getByRole('radio', { name: 'Green' }));
    expect(fake.invoked('maws.ask.answer')).toEqual([{ appSessionId: A, askId: 'toolu_a', answers: [{ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Green'] }] }]);
  });

  it('a double-click in the in-place form that completes it submits it once', async () => {
    render(<HoverAsk appSessionId={A} askId={ONE_CHOICE.askId} />);
    await fake.reply('maws.asks.list', { asks: [ONE_CHOICE] });
    await userEvent.setup().dblClick(within(section('q1')).getByRole('radio', { name: 'Blue' }));
    expect(fake.invoked('maws.ask.answer')).toEqual([{ appSessionId: A, askId: 'toolu_a', answers: [{ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] }] }]);
  });

  it('a double-click that leaves another question empty only picks; one beside skipped or decided questions submits', async () => {
    await mountWithAsk();
    const user = userEvent.setup();
    await user.dblClick(within(section('q1')).getByRole('radio', { name: 'Blue' }));
    expect(within(section('q1')).getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
    for (const id of ['q2', 'q3', 'q4']) fireEvent.click(within(section(id)).getByRole('button', { name: 'Skip' }));
    fireEvent.click(within(section('q5')).getByRole('button', { name: 'Decide for me' }));
    await user.dblClick(within(section('q1')).getByRole('radio', { name: 'Red' }));
    expect(fake.invoked('maws.ask.answer')).toHaveLength(1);
    expect((fake.invoked('maws.ask.answer')[0] as { answers: AskAnswer[] }).answers[0]).toEqual({ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Red'] });
  });

  it('a double-click on a multi-choice option or on Other… never submits', async () => {
    await mountWithAsk([{ ...ASK, questions: [QUESTIONS[1]!] }]);
    const user = userEvent.setup();
    await user.dblClick(within(section('q2')).getByRole('checkbox', { name: 'Mon' }));
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
    cleanup();
    resetAskSheets();
    await mountWithAsk([ONE_CHOICE]);
    await user.dblClick(within(section('q1')).getByRole('radio', { name: 'Other…' }));
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
  });
});

describe('the asks a session holds', () => {
  it('a restored tab (no params) reads the host’s table and shows the pending ask: the reload path', async () => {
    mount(undefined);
    expect(fake.invoked('maws.asks.list')).toEqual([{ appSessionId: A }]);
    expect(screen.queryByText('No open questions')).toBeNull(); // not known yet
    expect(document.querySelector('[data-standing="reading"]')).toBeTruthy();
    await fake.reply('maws.asks.list', { asks: [ASK] });
    expect(await screen.findByRole('heading', { name: 'Setup' })).toBeTruthy();
    expect(submitButton()).toBeTruthy();
  });

  it('a refused read says so in place of the resting state, and Retry reads again', async () => {
    mount(undefined);
    await fake.fail('maws.asks.list', 'engine host unavailable');
    expect(await screen.findByText("Couldn't read this session's questions")).toBeTruthy();
    expect(screen.queryByText('No open questions')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(fake.invoked('maws.asks.list')).toHaveLength(2);
    await fake.reply('maws.asks.list', { asks: [ASK] });
    expect(await screen.findByRole('heading', { name: 'Setup' })).toBeTruthy();
    expect(screen.queryByText("Couldn't read this session's questions")).toBeNull();
  });

  it('two open asks: a switcher between them, the drafts kept per ask', async () => {
    await mountWithAsk([ASK, { ...ASK, askId: 'toolu_b', title: 'Deploy', questions: [{ id: 'q1', question: 'Ship now?', modality: 'text' }] }]);
    const nav = screen.getByRole('navigation', { name: '2 open asks' });
    fireEvent.click(within(section('q1')).getByRole('radio', { name: 'Red' }));
    fireEvent.click(within(nav).getByRole('button', { name: 'Deploy' }));
    expect(screen.getByRole('heading', { name: 'Deploy' })).toBeTruthy();
    fireEvent.click(within(nav).getByRole('button', { name: 'Setup' }));
    expect(within(section('q1')).getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a cancelled ask says the session ended, offers nothing to submit, and can be dismissed', async () => {
    await mountWithAsk();
    applyAskEvents(A, [{ kind: 'maws.ask.cancelled', askId: 'toolu_a', toolUseId: 'toolu_a', reason: 'exit', id: 'e1', sessionId: 's', at: '', seq: 1, agentId: null, parentToolUseId: null } as never]);
    expect(await screen.findByText('This session ended before you answered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByText('No open questions')).toBeTruthy();
  });

  // E1 review: an interrupted turn withdraws the ask while the session lives on
  it('an ask the engine withdrew says the turn was interrupted', async () => {
    await mountWithAsk();
    applyAskEvents(A, [{ kind: 'maws.ask.cancelled', askId: 'toolu_a', toolUseId: 'toolu_a', reason: 'withdrawn', id: 'e1', sessionId: 's', at: '', seq: 1, agentId: null, parentToolUseId: null } as never]);
    expect(await screen.findByText('The turn was interrupted before you answered')).toBeTruthy();
    expect(screen.queryByText('This session ended before you answered')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull();
  });
});

describe('previews (P2-C3)', () => {
  const LAYOUT: AskQuestion = {
    id: 'p1', question: 'Which layout?', modality: 'choice',
    options: [{ label: 'Sidebar', preview: '```\n[nav] | body\n```' }, { label: 'Tabs', description: 'One row on top', preview: 'tabs **across** the top' }, { label: 'Stacked' }],
  };
  const pane = (id: string) => section(id).querySelector<HTMLElement>('[data-ask-preview]');

  it('only a question whose options carry previews has the pane, first showing the first option with one', async () => {
    await mountWithAsk([{ ...ASK, questions: [QUESTIONS[0]!, { ...LAYOUT, options: [{ label: 'None' }, ...LAYOUT.options!] }] }]);
    expect(pane('q1')).toBeNull();
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Sidebar');
    expect(pane('p1')?.textContent).toBe('```\n[nav] | body\n```');
    expect(within(section('p1')).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['None', 'Sidebar', 'Tabs', 'Stacked', 'Other…']);
  });

  it('follows the focused option, says when one has none, and keeps the last on Other', async () => {
    await mountWithAsk([{ ...ASK, questions: [LAYOUT] }]);
    const p1 = section('p1');
    fireEvent.focus(within(p1).getByRole('radio', { name: 'Tabs' }));
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Tabs');
    expect(within(pane('p1')!).getByText('tabs **across** the top')).toBeTruthy();
    fireEvent.click(within(p1).getByRole('radio', { name: 'Stacked' }));
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Stacked');
    expect(within(pane('p1')!).getByText('No preview for this option')).toBeTruthy();
    expect(pane('p1')?.querySelector('[data-markdown]')).toBeNull();
    fireEvent.click(within(p1).getByRole('radio', { name: 'Other…' }));
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Stacked');
  });

  // review fix: two asks often share question ids and labels; the second starts from its own selection, not the first's focus
  it('a switch to another ask starts from that ask’s own selection', async () => {
    const second: PendingAsk = { ...ASK, askId: 'toolu_b', toolUseId: 'toolu_b' as ToolUseId, requestId: 'r2' as RequestId, title: 'Again', questions: [LAYOUT] };
    await mountWithAsk([{ ...ASK, questions: [LAYOUT] }, second]);
    fireEvent.click(within(section('p1')).getByRole('radio', { name: 'Tabs' }));
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Tabs');
    fireEvent.click(screen.getByRole('button', { name: 'Again' }));
    await waitFor(() => expect(document.querySelector('[data-ask-sheet]')?.getAttribute('data-ask-id')).toBe('toolu_b'));
    expect(within(section('p1')).getByRole('radio', { name: 'Tabs' }).getAttribute('aria-checked')).toBe('false');
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Sidebar');
  });

  it('before any focus, the selected option’s', async () => {
    await mountWithAsk([{ ...ASK, questions: [LAYOUT] }]);
    fireEvent.click(within(section('p1')).getByRole('radio', { name: 'Tabs' }));
    cleanup(); // the drafts are the store's: a reopened sheet starts with no focus and the same selection
    mount({ askId: ASK.askId });
    expect(within(section('p1')).getByRole('radio', { name: 'Tabs' }).getAttribute('aria-checked')).toBe('true');
    expect(pane('p1')?.getAttribute('data-preview-of')).toBe('Tabs');
  });
});

describe('notes (P2-C3)', () => {
  it('Add note opens a focused field beside the answer; the toggles leave it be, and Submit carries it trimmed', async () => {
    await mountWithAsk();
    const colour = section('q1');
    expect(within(colour).queryByRole('textbox')).toBeNull();
    fireEvent.click(within(colour).getByRole('button', { name: 'Add note' }));
    const note = within(colour).getByRole('textbox', { name: 'Note on Which colour?' });
    expect(document.activeElement).toBe(note);
    expect(note.getAttribute('placeholder')).toBe('A note for the agent');
    expect(note.getAttribute('maxlength')).toBe('2000');
    expect(within(colour).queryByRole('button', { name: 'Add note' })).toBeNull();
    fireEvent.change(note, { target: { value: ' Anything warm \n' } });
    fireEvent.click(within(colour).getByRole('button', { name: 'Skip' }));
    expect(within(colour).getByRole('button', { name: 'Skip' }).getAttribute('aria-pressed')).toBe('true');
    expect((within(colour).getByRole('textbox', { name: 'Note on Which colour?' }) as HTMLTextAreaElement).value).toBe(' Anything warm \n');
    // the note's field is not part of the dimmed control
    expect(note.closest('[data-question-set]')).toBeNull();

    // an answer with a note; a note opened and left blank closes back to its button and sends nothing
    fireEvent.click(within(section('q3')).getByRole('button', { name: 'Add note' }));
    fireEvent.blur(within(section('q3')).getByRole('textbox', { name: 'Note on What should the title be?' }));
    expect(within(section('q3')).getByRole('button', { name: 'Add note' })).toBeTruthy();
    fireEvent.click(within(section('q2')).getByRole('checkbox', { name: 'Tue' }));
    fireEvent.click(within(section('q2')).getByRole('button', { name: 'Add note' }));
    fireEvent.change(within(section('q2')).getByRole('textbox', { name: 'Note on Which days?' }), { target: { value: 'Mornings only' } });
    fireEvent.click(submitButton());
    expect((fake.invoked('maws.ask.answer')[0] as { answers: AskAnswer[] }).answers.slice(0, 3)).toEqual([
      { id: 'q1', question: 'Which colour?', status: 'skipped', note: 'Anything warm' },
      { id: 'q2', question: 'Which days?', status: 'answered', value: ['Tue'], note: 'Mornings only' },
      { id: 'q3', question: 'What should the title be?', status: 'skipped' },
    ]);
  });
});

describe('a capsule’s ask, read-only', () => {
  const ANSWERED: AskRowData = {
    askId: 'toolu_old', toolUseId: 'toolu_old' as ToolUseId, title: null, context: null, blocking: true, questions: QUESTIONS, state: 'answered', error: null, cancelReason: null,
    answers: [
      { id: 'q1', question: 'Which colour?', status: 'answered', value: [], otherText: 'Teal' },
      { id: 'q2', question: 'Which days?', status: 'answered', value: ['Mon', 'Wed'] },
      { id: 'q3', question: 'What should the title be?', status: 'skipped', note: 'Name it\nafter the release' },
      { id: 'q4', question: 'Which folder holds the assets?', status: 'answered', value: ['/work/app-a/assets'] },
      { id: 'q5', question: 'Which repository is this for?', status: 'decide_for_me' },
    ],
  };

  it('shows an answered ask with no Submit and no controls, also when the store has never loaded anything', () => {
    // the sheet's state as a fresh renderer has it: never loaded, and nothing read before the body asks
    const state = askSheetTool.createState({ appSessionId: A, session: null, instanceId: 'ask-sheet:t', params: { askId: 'toolu_old', historical: ANSWERED } });
    expect(askSheet(A).getState().loaded).toBe(false);
    const Body = askSheetTool.render;
    render(<Body state={state} ctx={ctx()} />);
    expect(screen.getByRole('heading', { name: 'Questions' })).toBeTruthy();
    expect(screen.getByText('Answered')).toBeTruthy();
    expect(within(section('q1')).getByText('Other: Teal')).toBeTruthy();
    expect(within(section('q2')).getByText('Mon, Wed')).toBeTruthy();
    expect(within(section('q3')).getByText('Skipped')).toBeTruthy();
    expect(section('q3').querySelector('[data-ask-note]')?.textContent).toBe('NoteName it\nafter the release'); // P2-C3
    expect(within(section('q3')).getByText('Note').className).toContain('sr-only'); // the word cut (T298): the label is heard, not drawn
    expect(section('q2').querySelector('[data-ask-note]')).toBeNull();
    expect(within(section('q4')).getByText('/work/app-a/assets')).toBeTruthy();
    expect(within(section('q5')).getByText('Decided for me')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('a cancelled capsule says why: the turn was interrupted, else the session ended', () => {
    const shown = (historical: AskRowData) => {
      const state = askSheetTool.createState({ appSessionId: A, session: null, instanceId: 'ask-sheet:t', params: { askId: historical.askId, historical } });
      const Body = askSheetTool.render;
      const view = render(<Body state={state} ctx={ctx()} />);
      const text = view.container.textContent;
      view.unmount();
      return text;
    };
    const cancelled = { ...ANSWERED, state: 'cancelled', answers: null } as const;
    expect(shown({ ...cancelled, cancelReason: 'withdrawn' })).toContain('The turn was interrupted before you answered');
    expect(shown({ ...cancelled, cancelReason: 'exit' })).toContain('This session ended before you answered');
    expect(shown(cancelled)).toContain('This session ended before you answered'); // the disk path: no reason known
  });

  it('a pending capsule the host turns out not to hold says so, still read-only', async () => {
    mount({ askId: 'toolu_gone', historical: { ...ANSWERED, askId: 'toolu_gone', state: 'asked', answers: null } });
    await fake.reply('maws.asks.list', { asks: [] });
    expect(await screen.findByText('Can no longer be answered here')).toBeTruthy(); // the word cut (T296)
    expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull();
  });

  it('opening a pending capsule the host holds shows the live, answerable ask', async () => {
    mount({ askId: 'toolu_a', historical: { ...ANSWERED, askId: 'toolu_a', state: 'pending', answers: null } });
    await fake.reply('maws.asks.list', { asks: [ASK] });
    await waitFor(() => expect(submitButton()).toBeTruthy());
  });
});

it('no session: the sheet says to open one', () => {
  const Body = askSheetTool.render;
  render(<Body state={{ appSessionId: null }} ctx={ctx({ appSessionId: null, session: null })} />);
  expect(screen.getByText('Open a session to see its questions')).toBeTruthy();
});

// P5 O7 M8 ("An older peer"): a machine heard refusing `maws.ask.answer` as not offered greys Submit for its sessions,
// with the reason in place of the draft's (lane-b/remote-unavailable.ts)
describe('a session on a machine that doesn’t offer the answer', () => {
  it('greys Submit with the machine’s reason', async () => {
    const remote = addressOf(OTHER_MACHINE, 'app-a' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'app-a'), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
    try {
      const one: PendingAsk = { ...ASK, questions: [QUESTIONS[2]!] };
      const state = askSheetTool.createState({ appSessionId: remote, session: record(remote), instanceId: 'ask-sheet:r', params: { askId: one.askId } });
      const Body = askSheetTool.render;
      render(<Body state={state} ctx={ctx({ appSessionId: remote, session: record(remote, { directory: '/work/app-a' }) })} />);
      await fake.reply('maws.asks.list', { asks: [one] });
      await userEvent.type(within(section('q3')).getByRole('textbox', { name: 'What should the title be?' }), 'Hello');
      expect(submitButton()).toHaveProperty('disabled', false);
      act(() => heardRefusal('maws.ask.answer', { issues: { refusal: 'not-offered' } }, OTHER_MACHINE, TEST_MACHINE));
      expect(greyed(submitButton())).toBe(true);
      expect(accessibleDescription(submitButton())).toBe('mini doesn’t offer this');
      // U1a: Dismiss is gated as Submit is
      expect(greyed(screen.getByRole('button', { name: 'Dismiss' }))).toBe(true);
      expect(accessibleDescription(screen.getByRole('button', { name: 'Dismiss' }))).toBe('mini doesn’t offer this');
    } finally {
      resetRemoteSurfaces();
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    }
  });
});


// UX wave U1b (M6; O-17): the sheet opens only when the person opens it. An ask that arrives draws its form in its
// capsule's row (the in-place form) and opens no sheet; "Open beside" (`openAsk`, as the capsule's button calls it)
// opens the sheet with the same form and the draft the row holds, one draft in the session's store.
describe('Open beside', () => {
  const opened = (ask: PendingAsk) => ({
    id: 'e-opened', sessionId: 'eng-a', at: '2026-10-06T00:00:01.000Z', seq: 1, agentId: null, parentToolUseId: null,
    kind: 'maws.ask.opened', askId: ask.askId, toolUseId: ask.toolUseId, requestId: ask.requestId, blocking: ask.blocking, title: ask.title, context: ask.context, questions: ask.questions,
  });
  beforeEach(() => resetPanelStores());
  afterEach(() => resetPanelStores());

  it('opens the sheet with the row’s draft', async () => {
    const files = { id: 'files:aaaa0002', toolId: 'files', pinned: false };
    const { tool, probe } = probeTool(ASK_SHEET_TOOL_ID, { multiInstance: false, pinnable: false });
    registerPanelTool(tool);
    useLayout.setState({
      panelBySession: new Map([[SHOWN, { tabs: [files], activeTabId: files.id }]]),
      panelSurfaces: { version: 2, stacks: { [SHOWN]: [files.id] }, pinnedTools: [], contexts: {} },
    });
    const off = connectAsks();
    try {
      act(() => fake.event('session.eventBatch', { appSessionId: SHOWN, events: [opened(ASK)] }));
      expect(probe.created).toEqual([]); // the ask arrived in the session on screen and opened nothing
      render(<div data-testid="row"><HoverAsk appSessionId={SHOWN} askId={ASK.askId} /></div>);
      await fake.reply('maws.asks.list', { asks: [ASK] });
      const row = screen.getByTestId('row');
      fireEvent.click(within(row.querySelector<HTMLElement>('[data-question-id="q1"]')!).getByRole('radio', { name: 'Blue' }));
      const data: AskRowData = { askId: ASK.askId, toolUseId: 'toolu_a' as ToolUseId, title: ASK.title, context: ASK.context, blocking: true, questions: QUESTIONS, state: 'pending', answers: null, error: null, cancelReason: null };
      act(() => mawsTranscriptActionsOver(fake.client).openAsk(SHOWN, data)); // Open beside
      expect(probe.created.map((init) => [init.appSessionId, init.params])).toEqual([[SHOWN, { askId: ASK.askId, historical: data }]]);
      expect(surfaceTabs(useLayout.getState(), SHOWN).map((tab) => tab.toolId)).toEqual([ASK_SHEET_TOOL_ID]);
      const state = askSheetTool.createState({ appSessionId: SHOWN, session: record(SHOWN), instanceId: 'ask-sheet:beside', params: probe.created[0]!.params as AskSheetParams });
      const Sheet = askSheetTool.render;
      render(<div data-testid="sheet"><Sheet state={state} ctx={ctx({ appSessionId: SHOWN, session: record(SHOWN) })} /></div>);
      const sheetQ1 = screen.getByTestId('sheet').querySelector<HTMLElement>('[data-question-id="q1"]')!;
      expect(within(sheetQ1).getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
      expect(within(sheetQ1).getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('false');
    } finally {
      off();
    }
  });
});
