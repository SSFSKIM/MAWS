// Requests, boundaries, errors and spills (C6 M5): historical plan and question rows, the request slot with C7's card
// or the placeholder, boundary rows (the rewind reveal), error rows, and the spilled-result loader over fs.readSpill.
import type { EventId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { loadEventFixture, loadJournal, loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import { rowId } from '../../model/keys';
import { serializeRows } from '../../model/serialize';
import type { Row } from '../../model/rows';
import { api, builder, request, tool, uuid } from '../../model/test-events';
import { Disclosures } from '../context';
import { DEFAULT_ACTIONS } from '../default-actions';
import { renderRow, rowOf, spyActions, storeWith } from './test-support';
import { accessibleDescription, accessibleText } from '../../../test-support/accessible-text';

afterEach(cleanup);

const ofKind = <K extends Row['kind']>(rows: Row[], kind: K) => rows.filter((row): row is Extract<Row, { kind: K }> => row.kind === kind);

async function expanded(events: Parameters<typeof storeWith>[0]) {
  const store = await storeWith(events);
  useTranscriptStore.getState().expandAll(store.key);
  return store;
}

describe('plan row', () => {
  it('transcript/plan-outcomes: the plan through markdown and each outcome badge', async () => {
    const store = await expanded(journalToEvents(loadSyntheticJournal('plan-outcomes')));
    const plans = ofKind(store.rows(), 'plan');
    const badges = plans.map((plan) => {
      const view = renderRow(plan, { storeKey: store.key });
      const badge = view.container.querySelector('[data-outcome]')!.textContent;
      view.unmount();
      return badge;
    });
    expect(badges).toEqual(['Approved', 'Approved, context cleared', 'Kept planning: Add the delta-batch measurement before I approve.']);

    renderRow(plans[0], { storeKey: store.key });
    const region = screen.getByRole('region', { name: 'Plan' });
    expect(within(region).getByRole('heading', { name: 'Plan 1' })).toBeTruthy(); // the plan's own markdown heading
    expect(within(region).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Read the reducer.', 'Add the retraction case.', 'Extend the snapshot suite.']);
  });

  // happy-dom has no layout: the plan body's rendered height is stubbed (its collapsed box is 144 px).
  function renderedPlanHeight(height: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-plan-body') ? height : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) { return this.hasAttribute('data-plan-body') ? (this.hasAttribute('data-open') ? height : Math.min(height, 144)) : 0; },
    });
    onTestFinished(() => {
      // The stubs shadow happy-dom's own (on Element.prototype); removing them restores it.
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    });
  }
  async function planRow(plan: string, disclosures?: Disclosures) {
    const b = builder();
    b.turn('u1');
    b.toolUse('p1', 'ExitPlanMode', { plan });
    b.result('p1', 'approved');
    b.end(['u1']);
    const store = await expanded(b.events);
    const row = rowOf(store.rows(), 'plan');
    const mount = () => {
      renderRow(row, { storeKey: store.key, disclosures });
      const region = screen.getByRole('region', { name: 'Plan' });
      return { region, body: region.querySelector<HTMLElement>('[data-plan-body]')! };
    };
    const remount = () => {
      cleanup();
      return mount();
    };
    return { ...mount(), remount };
  }

  it('Show more follows the rendered height: a one-line plan that renders taller than 144 px is bounded and opens', async () => {
    renderedPlanHeight(400);
    const { region, body } = await planRow('# A plan with one tall diagram');
    expect(body.dataset.open).toBeUndefined();
    expect(body.dataset.overflows).toBe('');
    fireEvent.click(within(region).getByRole('button', { name: 'Show more' }));
    expect(body.dataset.open).toBe('');
    expect(within(region).getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(region).getByRole('button', { name: 'Show less' }));
    expect(body.dataset.open).toBeUndefined();
  });

  // The open state lives in the transcript's disclosures and outlives the row; the measurement is the mount's own. A
  // plan the virtualiser unmounts while open and mounts again keeps its Show less, and closing it measures again.
  it('an open plan remounted over the same disclosures still offers Show less, and closing it measures again', async () => {
    renderedPlanHeight(400);
    const { region, remount } = await planRow('# A plan with one tall diagram', new Disclosures());
    fireEvent.click(within(region).getByRole('button', { name: 'Show more' }));
    const again = remount();
    expect(again.body.dataset.open).toBe('');
    fireEvent.click(within(again.region).getByRole('button', { name: 'Show less' }));
    expect(again.body.dataset.open).toBeUndefined();
    expect(again.body.dataset.overflows).toBe('');
    expect(within(again.region).getByRole('button', { name: 'Show more' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('a twelve-step plan that renders within 144 px offers no Show more', async () => {
    renderedPlanHeight(120);
    const { region, body } = await planRow(['# Plan', '', ...Array.from({ length: 12 }, (_, i) => `${i + 1}. Step ${i + 1}.`)].join('\n'));
    expect(body.dataset.overflows).toBeUndefined();
    expect(within(region).queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('a plan with no outcome reads Pending, and a short plan has nothing to show more of', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('p1', 'ExitPlanMode', { plan: 'Just one step.' });
    b.end(['u1'], { terminalReason: 'aborted_streaming' });
    const store = await expanded(b.events);
    renderRow(rowOf(store.rows(), 'plan'), { storeKey: store.key });
    expect(document.querySelector('[data-outcome]')?.textContent).toBe('Pending');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

// W4: one compact widget, a line per question reading "header (or question) → answer".
// A line's drawn words: the question's tip description and its touch fact are no part of them (ticket 815)
const drawnWords = (line: Element) => {
  const copy = line.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden], [data-touch-fact]').forEach((element) => element.remove());
  return copy.textContent;
};
const lines = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-question]')].map(drawnWords);

describe('question row', () => {
  it('pass1/question-roundtrip: one line per question, header → answer, no options, previews or controls', async () => {
    const store = await expanded(journalToEvents(loadJournal('pass1', 'question-roundtrip')));
    const question = rowOf(store.rows(), 'question');
    const view = renderRow(question, { storeKey: store.key });
    const region = screen.getByRole('region', { name: 'Question' });
    expect(lines(region)).toEqual(['Color→Red', 'Fruits→Apple, Pear']);
    expect([...region.querySelectorAll('[data-question-label]')].map((label) => accessibleDescription(label))).toEqual(['Which color do you prefer?', 'Which fruits do you like?']); // ticket 815: the header's tip
    expect([...region.querySelectorAll<HTMLElement>('[data-question-label]')].map((label) => label.tabIndex)).toEqual([0, 0]); // the header takes the keyboard for it
    expect(region.querySelector('[title]')).toBeNull();
    expect(region.textContent).not.toContain('Blue'); // the options not chosen are not listed
    expect(region.textContent).not.toContain('A warm, bold color'); // nor their descriptions
    expect(region.textContent).not.toContain('This is a red preview');
    expect(region.textContent).not.toContain('Chosen');
    expect(view.container.querySelectorAll('button, input, textarea, select')).toHaveLength(0);
  });

  it('an answer that is no option reads as written; with no header the question names the line; an unanswered question says so', async () => {
    const questions = (answered: boolean) => {
      const b = builder();
      b.turn('u1');
      b.toolUse('q1', 'AskUserQuestion', { questions: [{ question: 'Which colour?', header: '', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }] });
      if (answered) b.result('q1', 'answered', { structured: { answers: { 'Which colour?': 'Teal, actually' } } });
      b.end(['u1']);
      return b.events;
    };
    const answered = await expanded(questions(true));
    let view = renderRow(rowOf(answered.rows(), 'question'), { storeKey: answered.key });
    expect(lines(view.container)).toEqual(['Which colour?→Teal, actually']);
    // board ticket 815: a line headed by the question itself adds no Tab stop for words on screen; its cut words keep
    // the whole question as their system tooltip
    const label = view.container.querySelector<HTMLElement>('[data-question-label]')!;
    expect([label.tabIndex, label.hasAttribute('aria-describedby'), label.closest('[data-question]')!.getAttribute('title')]).toEqual([-1, false, 'Which colour?']);
    view.unmount();
    const unanswered = await expanded(questions(false));
    view = renderRow(rowOf(unanswered.rows(), 'question'), { storeKey: unanswered.key });
    expect(lines(view.container)).toEqual(['Which colour?→Not answered']);
  });

  // Debt wave 4: Esc on the card answers a question with a plain permission deny, which C3 reports as
  // `question.answered` with no answers (recorded: pass3/question-deny). UX wave U1b (decision 10): the row reads the
  // question as dismissed, as the card's Dismiss names that decline.
  it('a question declined through a plain deny reads Dismissed, in the row and its export (pass3/question-deny)', async () => {
    const store = await expanded(journalToEvents(loadJournal('pass3', 'question-deny')));
    const row = rowOf(store.rows(), 'question');
    expect(row.answers).toEqual({});
    const view = renderRow(row, { storeKey: store.key });
    expect(lines(view.container)).toEqual(['Color→Dismissed']);
    expect(serializeRows([row])).toBe('**Color** Red or Blue?: Dismissed');
  });

  it('a partially answered row (the stepper skipped one) says Not answered for each question without an answer, and only for those', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('q1', 'AskUserQuestion', {
      questions: [
        { question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] },
        { question: 'Which fruits?', header: 'Fruits', multiSelect: true, options: [{ label: 'Apple' }, { label: 'Pear' }] },
      ],
    });
    b.result('q1', 'answered', { structured: { answers: { 'Which colour?': 'Blue' } } });
    b.end(['u1']);
    const store = await expanded(b.events);
    const view = renderRow(rowOf(store.rows(), 'question'), { storeKey: store.key });
    expect(lines(view.container)).toEqual(['Colour→Blue', 'Fruits→Not answered']);
  });

  // DC9 (the desk, 2026-10-17): doperpowers' ask tool draws as the built-in's question, its answers read from the
  // engine's summary its result carries.
  it('a question asked through doperpowers’ ask tool draws as a question row, header → answer', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('q1', 'mcp__doperpowers__AskUserQuestion', {
      questions: [
        { question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] },
        { question: 'Which fruits?', header: 'Fruits', multiSelect: true, options: [{ label: 'Apple' }, { label: 'Pear' }] },
      ],
      async: false,
    });
    const answered = 'The user answered: "Which colour?"="Teal, actually". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.';
    b.result('q1', answered, { structured: answered });
    b.end(['u1']);
    const store = await expanded(b.events);
    renderRow(rowOf(store.rows(), 'question'), { storeKey: store.key });
    expect(lines(screen.getByRole('region', { name: 'Question' }))).toEqual(['Colour→Teal, actually', 'Fruits→Not answered']);
  });
});

// UX wave U1b (§B, rule 3; §C): no row is made for a request; a pending question's own row is derived while it waits
// (its form drawn there by the host's renderer while the session's list names its call), and the slot kind passes only
// the rows a host makes itself (desk web's tail) and the transcript's end row.
describe('request slot', () => {
  function pendingQuestion() {
    const b = builder();
    b.turn('u1');
    b.toolUse('q1', 'AskUserQuestion', { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }] }] });
    b.emit('question.requested', { requestId: request('r1'), toolUseId: tool('q1'), questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: null, preview: null }] }] });
    return b;
  }
  const hostSlot = { id: 'desk-tail:request:k' as never, turnId: null, at: '', kind: 'request_slot' as const, requestId: request('desk-tail:request:k'), toolUseId: null, requestKind: 'permission' as const, toolName: 'Bash', requestedAt: '' };

  it('without renderRequest: a host’s slot is a status line saying what waits', () => {
    renderRow(hostSlot);
    expect(screen.getByRole('status').textContent).toBe('Waiting for you · Bash · answer in the composer');
  });

  it('with renderRequest: the supplied node and no placeholder', () => {
    const renderRequest = vi.fn((row: Extract<Row, { kind: 'request_slot' }>) => <div data-card="">Card for {row.requestId}</div>);
    const view = renderRow(hostSlot, { renderRequest });
    expect(renderRequest).toHaveBeenCalledWith(hostSlot);
    expect(view.container.querySelector('[data-card]')?.textContent).toBe('Card for desk-tail:request:k');
    expect(view.container.textContent).not.toContain('Waiting for you');
  });

  it('a pending question has its own row and no slot; question.answered fills that row in place', async () => {
    const b = pendingQuestion();
    const store = await storeWith(b.events);
    const before = store.rows();
    expect(ofKind(before, 'request_slot')).toEqual([]);
    const at = before.findIndex((row) => row.kind === 'question');
    expect(before[at]).toMatchObject({ id: rowId.question(tool('q1')), answers: null });
    const answered = builder('2026-09-28T10:00:05.000Z');
    answered.emit('question.answered', { requestId: request('r1'), toolUseId: tool('q1'), answers: { 'Which colour?': 'Red' } }, { id: 'answer' });
    act(() => store.push(answered.events));
    const after = store.rows();
    expect(after[at]).toMatchObject({ kind: 'question', id: rowId.question(tool('q1')), turnId: before[at].turnId, answers: { 'Which colour?': 'Red' } });
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
  });
});

describe('boundary row', () => {
  // The word cut (T50): the branch line reads its fact; its second sentence waits on the line, which takes the keyboard
  it('a conversation fork draws its fact, its sentence on pointing or focus, and its identifiers nowhere', async () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Previous path');
    b.emit('boundary.retraction', { retractedMessageUuids: [uuid('m1-u0')], reason: 'transcript_branch', fallbackModel: null });
    b.end(['u1']);
    const store = await storeWith(b.events);
    const boundary = ofKind(store.rows(), 'boundary')[0];
    const view = renderRow(boundary, { storeKey: store.key });
    const sentence = 'Later messages from the previous path are no longer part of the current conversation history';
    const element = view.container.querySelector<HTMLElement>('[data-boundary-kind="retraction"]')!;
    expect(accessibleText(element)).toBe('Continued from an earlier point');
    const owner = screen.getByText('Continued from an earlier point');
    expect(owner.tabIndex).toBe(0);
    // the owner's ruling on board ticket 815 (2026-11-28): the identifiers are told nowhere, the tip is the sentence alone
    expect(document.getElementById(owner.getAttribute('aria-describedby')!)?.textContent).toBe(sentence);
    act(() => owner.focus());
    expect(screen.getByRole('tooltip').textContent).toBe(sentence);
    expect(element.querySelector('[title]')).toBeNull();
    expect(element.getAttribute('title')).toBeNull();
    expect(accessibleText(element)).not.toMatch(/transcript_branch|m1-u0|Another process|Response retracted/);
    expect(element.querySelector('button')).toBeNull();
  });

  // The touch rule (ticket 830): where nothing points, the second sentence stands after the line's words, drawn by the
  // stylesheet alone (ui/touch-fact.test.tsx) and hidden from assistive technology, which hears it as their description
  it('stands a fork’s second sentence after its words for a screen that cannot point, hidden from assistive technology', async () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Previous path');
    b.emit('boundary.retraction', { retractedMessageUuids: [uuid('m1-u0')], reason: 'transcript_branch', fallbackModel: null });
    b.end(['u1']);
    const store = await storeWith(b.events);
    renderRow(ofKind(store.rows(), 'boundary')[0], { storeKey: store.key });
    const owner = screen.getByText('Continued from an earlier point');
    const fact = [...owner.parentElement!.children].find((element) => element.hasAttribute('data-touch-fact'))!; // after the words
    expect([fact.getAttribute('data-touch-fact'), fact.getAttribute('aria-hidden')]).toEqual(['', 'true']);
    expect(fact.textContent).toBe('Later messages from the previous path are no longer part of the current conversation history'); // the sentence alone: the identifiers are no fact for a phone (ticket 815)
    expect(accessibleDescription(owner).startsWith(fact.textContent!)).toBe(true);
  });

  it('transcript/boundaries: compaction and retraction read as boundaries, and the retracted text row is gone from where the boundary stands', async () => {
    const store = await expanded(journalToEvents(loadSyntheticJournal('boundaries')));
    const boundaries = ofKind(store.rows(), 'boundary');
    expect(boundaries.map((row) => row.boundaryKind)).toEqual(['retraction', 'compaction']);
    const view = renderRow(boundaries[0], { storeKey: store.key });
    expect(accessibleText(view.container.querySelector('[data-boundary-kind="retraction"]')!)).toBe('Response retracted · refusal · switched to claude-sonnet-5');
    expect(view.container.querySelector('button')).toBeNull();
    // the owner's ruling on board ticket 815 (2026-11-28): a line with only identifiers to tell is plain words, with no
    // tooltip, no Tab stop and no system title
    view.unmount();
    const compaction = renderRow(boundaries[1], { storeKey: store.key }).container.querySelector<HTMLElement>('[data-boundary-kind="compaction"]')!;
    expect(boundaries[1]!.detail, 'the row has identifiers to tell').toBeTruthy();
    expect([compaction.querySelector('[tabindex]'), compaction.querySelector('[title]'), compaction.getAttribute('title'), compaction.querySelector('[aria-describedby]')]).toEqual([null, null, null, null]);
    expect(accessibleText(compaction)).not.toContain(boundaries[1]!.detail!);
  });

  it('a retraction naming a message removes its text row and leaves the boundary in its place in event order', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 0);
    b.result('t1', 'a');
    b.text('m2', 0, 'A refused answer');
    b.text('m3', 0, 'The fallback answer');
    b.end(['u1']);
    const store = await expanded(b.events);
    const before = store.rows();
    const at = before.findIndex((row) => row.id === rowId.text(api('m2'), 0));
    expect(before[at]).toMatchObject({ kind: 'assistant_text', markdown: 'A refused answer' });
    const later = builder('2026-09-28T10:00:05.000Z');
    later.emit('boundary.retraction', { retractedMessageUuids: [uuid('m2-u0')], reason: 'refusal', fallbackModel: 'claude-sonnet-5' }, { id: 'retract' });
    act(() => store.push(later.events));
    const after = store.rows();
    expect(after.slice(0, at)).toEqual(before.slice(0, at));
    // W1: a turn's rows are in event order, and this retraction arrived after the fallback answer; the turn's line
    // ends the turn (board ticket 789)
    expect(after.slice(at).map((row) => row.kind)).toEqual(['assistant_text', 'boundary', 'divider']);
    expect(after.at(-2)).toMatchObject({ kind: 'boundary', boundaryKind: 'retraction', id: rowId.boundary('retract' as EventId) });
    expect(after.some((row) => row.kind === 'assistant_text' && row.markdown === 'A refused answer')).toBe(false);
    expect(after).toHaveLength(before.length);
  });
});

describe('error row', () => {
  it('reads by severity: a retry updated in place, a failed reconnect, a process exit with its lost approvals', async () => {
    const retry = rowOf(ofKind((await expanded(journalToEvents(loadSyntheticJournal('boundaries')))).rows(), 'error').filter((row) => row.scope === 'api'), 'error');
    let view = renderRow(retry);
    expect(view.container.querySelector('[data-severity="transient"][data-scope="api"]')?.textContent).toBe('Retrying (2/10) · 529 Overloaded');
    view.unmount();
    const reconnect = ofKind((await storeWith(loadEventFixture('reconnect'))).rows(), 'error').find((row) => row.scope === 'reconnect')!;
    view = renderRow(reconnect);
    expect(view.container.querySelector('[data-severity="error"]')?.textContent).toBe('Could not reconnect · engine binary missing');
    view.unmount();
    const exit = ofKind((await storeWith(loadEventFixture('process-exit'))).rows(), 'error').find((row) => row.scope === 'exit')!;
    view = renderRow(exit);
    expect(view.container.querySelector('[data-scope="exit"]')?.textContent).toBe('Session process exited (crash) · 1 approval lost');
  });
});

describe('spilled result', () => {
  afterEach(() => {
    delete (window as { maws?: PreloadBridge }).maws;
  });

  it('events/spill: Load full result (184 KB), then the last lines of the content from fs.readSpill, and all of it one press further, capped with the omitted marker over 64 KB', async () => {
    const content = `${'line of the build log\n'.repeat(5000)}BUILD OK`; // about 107 KB
    const invoke = vi.fn(() => Promise.resolve({ ok: true, value: { content, bytes: content.length, offset: 0, length: content.length, truncated: false } }));
    (window as { maws?: PreloadBridge }).maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const store = await storeWith(loadEventFixture('spill'));
    useTranscriptStore.getState().expandAll(store.key, { cells: true });
    const cellRow = () => store.rows().find((row) => row.kind === 'cell' || row.kind === 'group')!;
    const view = renderRow(cellRow(), { storeKey: store.key, actions: { ...spyActions(), loadSpill: DEFAULT_ACTIONS.loadSpill } });
    const load = screen.getByRole('button', { name: 'Load full result (184 KB)' });
    expect(view.container.textContent).toContain('[3/1200] compiling src/view/List.tsx'); // the wire preview until then
    fireEvent.click(load);
    expect(invoke).toHaveBeenCalledWith('fs.readSpill', { path: '/Users/owner/.claude/projects/-tmp-demo/session/tool-results/toolu_spill_1.txt', length: 2 * 1024 * 1024 }, TEST_MACHINE);
    await waitFor(() => expect(useTranscriptStore.getState().entries[store.key].state.ui.spills.values().next().value?.state).toBe('loaded'));
    view.rerenderRow(cellRow());
    expect(screen.queryByRole('button', { name: /Load full result/ })).toBeNull();
    const output = () => view.container.querySelector('.transcript-output')!;
    expect(output().textContent).toMatch(/BUILD OK$/); // what a command printed last comes first
    expect(output().textContent!.match(/line of the build log/g)).toHaveLength(9);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5,001 lines' }));
    expect(output().textContent).toMatch(/BUILD OK$/);
    expect(output().querySelector('[data-omitted]')?.textContent).toMatch(/\d+ KB omitted/);
  });

  // A spill whose size the engine did not report (a generic tool's spill), larger than the 2 MB the loader reads.
  async function unknownSizeSpill() {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'mcp__big__dump', {});
    b.result('t1', 'Output too large (3.1MB). Full output saved to: /cfg/tool-results/t1.txt', { spillPath: '/cfg/tool-results/t1.txt' });
    b.end(['u1']);
    const store = await storeWith(b.events);
    useTranscriptStore.getState().expandAll(store.key, { cells: true });
    const cellRow = () => store.rows().find((row) => row.kind === 'cell' || row.kind === 'group')!;
    const spillOf = () => {
      const row = cellRow();
      const cell = row.kind === 'cell' ? row : row.kind === 'group' ? row.cells[0] : null;
      return cell && 'spill' in cell.detail ? cell.detail.spill : null;
    };
    return { store, cellRow, spillOf };
  }

  it('an unknown-size spill answered truncated by fs.readSpill is partial: the head, then Showing the first 2 MB with Open full log', async () => {
    const invoke = vi.fn(() => Promise.resolve({ ok: true, value: { content: 'head of the dump', bytes: 3_250_000, offset: 0, length: 16, truncated: true } }));
    (window as { maws?: PreloadBridge }).maws = { localMachine: TEST_MACHINE, invoke, on: vi.fn(() => () => {}) } as unknown as PreloadBridge;
    const { store, cellRow, spillOf } = await unknownSizeSpill();
    expect(spillOf()).toMatchObject({ bytes: null, state: 'not_loaded' });
    const actions = { ...spyActions(), loadSpill: DEFAULT_ACTIONS.loadSpill };
    const view = renderRow(cellRow(), { storeKey: store.key, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    await waitFor(() => expect(spillOf()?.state).toBe('partial'));
    view.rerenderRow(cellRow());
    expect(spillOf()?.content).toBe('head of the dump');
    expect(view.container.textContent).toContain('head of the dump');
    const marker = view.container.querySelector<HTMLElement>('.transcript-spill [data-omitted], [data-omitted]')!;
    expect(marker.textContent).toContain('Showing the first 2 MB');
    fireEvent.click(within(marker).getByRole('button', { name: 'Open full log' }));
    expect(actions.openFullLog).toHaveBeenCalledTimes(1);
  });

  it('a caller’s own loadSpill that returns a cap-sized result is taken as partial too', async () => {
    const { store, cellRow, spillOf } = await unknownSizeSpill();
    const loadSpill = vi.fn(() => Promise.resolve('x'.repeat(2 * 1024 * 1024)));
    renderRow(cellRow(), { storeKey: store.key, actions: { ...spyActions(), loadSpill } });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    await waitFor(() => expect(spillOf()?.state).toBe('partial'));
  });

  // The word cut (T26): while the whole result loads, a quiet spinner stands where Load was, its words its name
  it('while the load is out, a quiet spinner named by the wait stands where Load was, and no words', async () => {
    const store = await storeWith(loadEventFixture('spill'));
    useTranscriptStore.getState().expandAll(store.key, { cells: true });
    const cellRow = () => store.rows().find((row) => row.kind === 'cell' || row.kind === 'group')!;
    const loadSpill = vi.fn(() => new Promise<string>(() => {}));
    const view = renderRow(cellRow(), { storeKey: store.key, actions: { ...spyActions(), loadSpill } });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result (184 KB)' }));
    view.rerenderRow(cellRow());
    expect(screen.queryByRole('button', { name: /Load full result/ })).toBeNull();
    expect(view.container.textContent).not.toContain('Loading the full result');
    expect(await screen.findByRole('progressbar', { name: 'Loading the full result…' }, { timeout: 1_000 })).toBeTruthy();
  });

  it('a failed load says why and offers Retry', async () => {
    const store = await storeWith(loadEventFixture('spill'));
    useTranscriptStore.getState().expandAll(store.key, { cells: true });
    const cellRow = () => store.rows().find((row) => row.kind === 'cell' || row.kind === 'group')!;
    const loadSpill = vi.fn(() => Promise.reject(new Error('path outside the engine store')));
    const view = renderRow(cellRow(), { storeKey: store.key, actions: { ...spyActions(), loadSpill } });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result (184 KB)' }));
    await waitFor(() => expect(useTranscriptStore.getState().entries[store.key].state.ui.spills.values().next().value?.state).toBe('failed'));
    view.rerenderRow(cellRow());
    expect(view.container.textContent).toContain('Could not load the full result · path outside the engine store');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(loadSpill).toHaveBeenCalledTimes(2);
  });
});
