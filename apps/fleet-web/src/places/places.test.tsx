// @vitest-environment happy-dom
// Tasks and Questions mounted (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b), over a stand-in copy
// a test sets: the components draw a machine's records through Fleet's hosts, and nothing an agent wrote reaches the
// page as a diagram's markup (V6; H7's S19): a closed mermaid fence in a task's body, in an agent's comment and in a
// question is drawn as code, and the diagram's module is never requested. What the places keep for the session goes
// with the copy. The mermaid plugin module is mocked as the components' own suites mock it: what is under test is
// whether it is requested, which its factory records.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreIndexKind, StoreRead } from 'org-protocol';
import { questionBody } from '@shared/sheet/store';
import type { Pressed } from '@shared/store-host/host';
import { DEFAULT_BOARD_VIEW } from '@shared/task-board/view';
import { EMPTY_BOARD_MEMORY } from '../../../../src/renderer/src/task-board/memory';
import { pinModel } from '../../../../src/renderer/src/sheet/test-support/pin';
import { pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import type { Route } from '../addresses';
import { ShellContext } from '../shell/context';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { QuestionsPlace } from './questions/QuestionsPlace';
import { PlacesState } from './state';
import { TasksPlace } from './tasks/TasksPlace';

const requested = vi.hoisted(() => ({ count: 0 }));
vi.mock('@streamdown/mermaid', () => {
  requested.count += 1; // the module's factory runs at its first import, which is the request
  return {
    createMermaidPlugin: () => ({
      name: 'mermaid',
      type: 'diagram',
      language: 'mermaid',
      getMermaid: () => ({ initialize: () => {}, render: async () => ({ svg: '<svg data-fake-diagram="true"></svg>' }) }),
    }),
  };
});

// Streamdown lays a diagram out once its block has been in view (an IntersectionObserver, which happy-dom never fires)
class InView {
  constructor(private readonly callback: (entries: { isIntersecting: boolean; target: Element }[], observer: InView) => void) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target }], this);
  }
  takeRecords = () => [];
  unobserve() {}
  disconnect() {}
}
beforeEach(() => vi.stubGlobal('IntersectionObserver', InView));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const M = 'm-0123456789abcdef';
const NOW = new Date().toISOString();
const FENCE = (edge: string) => `\`\`\`mermaid\nflowchart LR\n  ${edge}\n\`\`\``;
const ASKER = '5eed0000-0000-4000-8000-0000000000a1';

const kind = (name: string, set: number, ids: string[]): StoreIndexKind =>
  ({ kind: name, form: 'whole', listed: NOW, status: { on: true, readOnly: false, set }, private: 0, records: ids.map((id) => ({ id, digest: 'a'.repeat(64) })) }) as StoreIndexKind;

const TASK = pinTask({
  body: `The plan:\n\n${FENCE('A --> B')}\n\nAfter.`,
  files: [],
  comments: [{ n: 1, seq: 3, by: { session: ASKER, alias: 'importer', agent: null }, at: NOW, text: `Revised:\n\n${FENCE('C --> D')}`, outcome: null }],
  outcomes: [],
});
const taskRecord: StoreRead = { envelope: { v: 1, kind: 'task', id: TASK.id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: { v: 1, task: TASK, wakesMaws: false }, digest: 'b'.repeat(64) } as StoreRead;

const SHEET = (() => {
  const model = pinModel('answer-applied', 'before')!;
  const [first, ...rest] = model.open;
  return { ...model, open: [{ ...first!, question: `Which way?\n\n${FENCE('E --> F')}` }, ...rest] };
})();
const sheetRecord: StoreRead = {
  envelope: { v: 1, kind: 'question', id: SHEET.session, whose: { of: 'machine' }, lapses: null, bytes: [] },
  body: questionBody(SHEET, SHEET.session, Object.fromEntries(SHEET.open.map((q) => [q.id, 'a'.repeat(64)]))),
  digest: 'c'.repeat(64),
} as StoreRead;

/** A copy of one machine, live until `stop`, holding these question records. */
function stand(questions: StoreRead[] = [sheetRecord], pressed: (places: PlacesState) => void = () => {}) {
  const listeners = new Set<() => void>();
  let live = true;
  const studio: MachineCopy = { ref: M, name: 'studio', store: true, indexed: true, heard: NOW, silent: false, kinds: [kind('task', 9, [TASK.id]), kind('question', 4, questions.map((read) => read.envelope.id))], presses: [] };
  const [machines, tasks, sheets, none] = [[studio], [taskRecord], questions, []];
  const copy = {
    machines: () => (live ? machines : none),
    rostered: () => live,
    records: (_m: string, k: string) => (!live ? none : k === 'task' ? tasks : k === 'question' ? sheets : none),
    presses: () => none,
    bytesUrl: () => '',
    feedDown: () => false,
    live: () => live,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const frames = { made: 0, stopped: 0 };
  const places: PlacesState = new PlacesState({
    copy: copy as unknown as LiveCopy,
    acts: { press: async (): Promise<Pressed> => (pressed(places), { sent: 'no', message: 'not in this suite' }), again: () => {}, cancelPress: async () => ({}) as never, upload: async () => 'a'.repeat(64) as never },
    client: { fileBytes: async () => new Uint8Array(), mark: async () => ({}) as never },
    frameOrigin: 'https://frames.test',
    frames: () => {
      frames.made += 1;
      return { host: { frame: async () => ({ ok: false }), open: () => {} }, stop: () => void (frames.stopped += 1) };
    },
  });
  const stop = () => {
    live = false;
    for (const listener of [...listeners]) listener();
  };
  return { copy: copy as unknown as LiveCopy, places, stop, frames };
}

function draw(View: typeof TasksPlace, route: Route, at = stand()) {
  render(
    <ShellContext.Provider value={{ copy: at.copy, places: at.places, go: () => {} }}>
      <View route={route} />
    </ShellContext.Provider>,
  );
  return at;
}

describe('nothing an agent wrote is drawn as a diagram on Fleet’s origin', () => {
  it('draws a task’s mermaid fence, in its body and in a comment, as code, and never requests the diagram’s module', async () => {
    draw(TasksPlace, { at: 'task', machine: M, task: TASK.id });
    await waitFor(() => expect(document.body.textContent).toContain('A --> B'));
    await waitFor(() => expect(document.body.textContent).toContain('C --> D'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('[data-fake-diagram]')).toBeNull();
    expect(document.querySelector('svg[id^="mermaid"]')).toBeNull();
    expect(requested.count).toBe(0);
  });

  it('draws a question’s mermaid fence as code, and never requests the diagram’s module', async () => {
    draw(QuestionsPlace, { at: 'sheet', machine: M, id: SHEET.session, question: null });
    await waitFor(() => expect(document.body.textContent).toContain('E --> F'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('[data-fake-diagram]')).toBeNull();
    expect(requested.count).toBe(0);
  });
});

describe('a Mac the roster does not name', () => {
  const ABSENT = 'm-fedcba9876543210';
  it('is said to be no Mac of Fleet’s, with the way back to the list, by a task’s address and by a sheet’s', () => {
    draw(TasksPlace, { at: 'task', machine: ABSENT, task: TASK.id });
    expect(document.querySelector('[data-testid="no-mac"] a')?.getAttribute('href')).toBe('/tasks');
    cleanup();
    draw(QuestionsPlace, { at: 'sheet', machine: ABSENT, id: SHEET.session, question: null });
    expect(document.querySelector('[data-testid="no-mac"] a')?.getAttribute('href')).toBe('/questions');
  });
});

describe('a sheet’s address', () => {
  it('leads to the conversation’s other sheets above a record too large to send', () => {
    const K = '5eed0000-0000-4000-8000-0000000000b2';
    const stub: StoreRead = { envelope: { v: 1, kind: 'question', id: K, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: { stub: 'too-large', title: 'Winter timetable import', state: 'open' }, digest: 'f'.repeat(64) } as StoreRead;
    const kept: StoreRead = { ...sheetRecord, envelope: { ...sheetRecord.envelope, whose: { of: 'session', session: K } }, body: questionBody(SHEET, K, Object.fromEntries(SHEET.open.map((q) => [q.id, 'a'.repeat(64)]))) } as unknown as StoreRead;
    draw(QuestionsPlace, { at: 'sheet', machine: M, id: K, question: null }, stand([stub, kept]));
    expect(document.body.textContent).toContain('Winter timetable import');
    expect(document.querySelector('[data-sheet-others] a')?.getAttribute('href')).toBe(`/machines/${M}/s/${SHEET.session}`);
  });
});

describe('the board’s memory', () => {
  it('is updated before the board’s `onMemory` returns: a Done is sent with its note already held as the board’s', async () => {
    const seen: string[] = [];
    const at = stand(undefined, (places) => void seen.push(JSON.stringify(places.boardMemory())));
    draw(TasksPlace, { at: 'task', machine: M, task: TASK.id }, at);
    const note = await screen.findByRole('textbox', { name: /^Your note on/ });
    act(() => void fireEvent.change(note, { target: { value: 'Signed in; it loads.' } }));
    const typed = JSON.stringify(at.places.boardMemory());
    expect(typed).toContain('Signed in; it loads.');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Done$/ })));
    await waitFor(() => expect(seen).toHaveLength(1));
    // What the press saw as it was sent is what the Done's own update wrote over the typed note: had `onMemory` only
    // queued it, the press would have seen the memory as typed
    expect(seen[0]).not.toBe(typed);
  });
});

describe('what the places keep for the session', () => {
  it('is one host of each kind a machine, and drops its memory, view, filter and hosts and stops its frames when the copy stops', async () => {
    const { places, stop, frames } = stand();
    const [board, sheet] = [places.boardHost(M), places.sheetHost(M)];
    expect(places.boardHost(M)).toBe(board);
    expect(places.sheetHost(M)).toBe(sheet);
    places.setBoardView({ ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'newest' } });
    places.setTaskFilter(M);
    expect(frames.made).toBe(0); // made at the first frame a card asks for
    await places.boardHost(M).frame!('<p>a block</p>');
    await places.sheetHost(M).frame!('<p>a preview</p>');
    expect(frames.made).toBe(1);
    places.rememberBoard((memory) => ({ ...memory, second: [{ task: `${M}/t1`, note: 'kept' }] as never }));
    places.rememberSheet(M, SHEET.session, (memory) => ({ ...memory, acts: [{ key: 'k' }] as never }));
    expect(places.boardMemory()).not.toBe(EMPTY_BOARD_MEMORY);
    stop();
    expect(places.boardMemory()).toBe(EMPTY_BOARD_MEMORY);
    expect(places.sheetMemory(M, SHEET.session).acts).toEqual([]);
    expect(frames.stopped).toBe(1);
    expect(places.boardView()).toBe(DEFAULT_BOARD_VIEW);
    expect(places.taskFilter()).toBeNull();
    expect(places.boardHost(M)).not.toBe(board);
    expect(places.sheetHost(M)).not.toBe(sheet);
    // A late update, a Send's answer after the session ended, keeps nothing
    places.rememberBoard((memory) => ({ ...memory, second: [{ task: `${M}/t1`, note: 'late' }] as never }));
    expect(places.boardMemory()).toBe(EMPTY_BOARD_MEMORY);
  });
});
