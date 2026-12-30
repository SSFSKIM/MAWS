// Requests and spills (C6 M5): historical plan and question rows, and the spilled-result loader over fs.readSpill.
import type { PreloadBridge } from '@shared/ipc/schema';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { loadEventFixture, loadJournal } from '../../../../../../test/support/fixtures';
import { ipcError } from '@shared/ipc/errors';
import { RESULT_BYTES } from '@shared/ipc/schema/history';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import { serializeRows } from '../../model/serialize';
import { builder } from '../../model/test-events';
import { Disclosures } from '../context';
import { DEFAULT_ACTIONS } from '../default-actions';
import { renderRow, rowOf, spyActions, storeWith } from './test-support';
import { accessibleDescription } from '../../../test-support/accessible-text';

afterEach(cleanup);

async function expanded(events: Parameters<typeof storeWith>[0]) {
  const store = await storeWith(events);
  useTranscriptStore.getState().expandAll(store.key);
  return store;
}

describe('plan row', () => {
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

describe('spilled result', () => {
  afterEach(() => {
    delete (window as { maws?: PreloadBridge }).maws;
  });

  it('events/spill: Load full result (184 KB), then the whole content from fs.readSpill, its last lines one press away, capped with the omitted marker over 64 KB', async () => {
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
    expect(output().textContent).toMatch(/BUILD OK$/); // who loads the whole asked for all of it
    expect(output().querySelector('[data-omitted]')?.textContent).toMatch(/\d+ KB omitted/);
    fireEvent.click(view.container.querySelector('.transcript-shell-lines')!);
    expect(output().textContent!.match(/line of the build log/g)).toHaveLength(9);
    expect(output().textContent).toMatch(/BUILD OK$/);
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

  it('a cut between remote parts resumes at the confirmed byte, on the original result', async () => {
    const value = { is: 'part', version: 'v1', bytes: 7 };
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { ...value, content: '字', offset: 0, length: 3, truncated: true } })
      .mockResolvedValueOnce({ ok: false, error: ipcError('host_unavailable', 'away') })
      .mockResolvedValueOnce({ ok: true, value: { ...value, content: 'done', offset: 3, length: 4, truncated: false } });
    (window as { maws?: PreloadBridge }).maws = { localMachine: OTHER_MACHINE, invoke } as unknown as PreloadBridge;
    const { store, cellRow, spillOf } = await unknownSizeSpill();
    const actions = { ...spyActions(), loadSpill: DEFAULT_ACTIONS.loadSpill };
    const view = renderRow(cellRow(), { storeKey: store.key, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    const first = { of: { conversation: 'test-session' }, item: { is: 'spill', toolUseId: 't1' }, offset: 0, length: RESULT_BYTES };
    expect(invoke).toHaveBeenCalledWith('history.result', first, TEST_MACHINE);
    await waitFor(() => expect(spillOf()?.state).toBe('failed'));
    view.rerenderRow(cellRow());
    expect(screen.getByText(/doesn’t answer/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(spillOf()?.state).toBe('loaded'));
    expect(spillOf()?.content).toBe('字done');
    const next = ['history.result', { ...first, offset: 3, version: 'v1' }, TEST_MACHINE];
    expect(invoke.mock.calls.slice(1)).toEqual([next, next]);
  });

  it('a fully loaded spill bigger than the inline detail still offers the omitted middle in Log', async () => {
    const { store, cellRow, spillOf } = await unknownSizeSpill();
    const actions = { ...spyActions(), loadSpill: async () => 'a'.repeat(80 * 1024) };
    const view = renderRow(cellRow(), { storeKey: store.key, actions });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    await waitFor(() => expect(spillOf()?.state).toBe('loaded'));
    view.rerenderRow(cellRow());
    fireEvent.click(screen.getByRole('button', { name: 'Open full log' }));
    expect(actions.openFullLog).toHaveBeenCalledWith(expect.objectContaining({ toolUseId: 't1' }), store.key);
  });

  it('a refusal is final, and never falls back to a path', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, value: { is: 'gone', why: 'rewound' } });
    (window as { maws?: PreloadBridge }).maws = { localMachine: OTHER_MACHINE, invoke } as unknown as PreloadBridge;
    const { store, cellRow, spillOf } = await unknownSizeSpill();
    const view = renderRow(cellRow(), { storeKey: store.key, actions: { ...spyActions(), loadSpill: DEFAULT_ACTIONS.loadSpill } });
    fireEvent.click(screen.getByRole('button', { name: 'Load full result' }));
    await waitFor(() => expect(spillOf()?.state).toBe('failed'));
    view.rerenderRow(cellRow());
    expect(screen.getByText('This result is no longer here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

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
    expect(actions.openFullLog).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ toolUseId: 't1' }), store.key);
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
