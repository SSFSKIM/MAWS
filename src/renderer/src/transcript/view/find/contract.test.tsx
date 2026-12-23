// UX wave U3b, landing 2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27,
// Interfaces §J "The contract", acceptance 27 and the unit half of 16 about what counts): a counted match is a markable
// match. For every searched kind, and each drawing of it, the row is mounted; find takes its parts and their words (a
// pure function's, or the row's own drawing read by the walk); and over a set of queries, the matches counted in a
// part's words and the ranges registered in that part's scope are the same in number, each range's text folding to the
// query. The words a pure function gives are the scope's drawn words exactly, and the detached drawing of a row gives
// the words its mounted drawing gives. Chrome is never marked.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup } from '@testing-library/react';
import type { JsonObject } from 'desk-hub/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../../../test/support/fixtures';
import { item } from '../../../../../../test/support/builders';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { freshSource, subagentLookupOf } from '../../../lane-a/plane-transcript';
import { itemFor, type RequestEvent } from '../../../request-card/test-requests';
import { useAttention } from '../../../stores/attention';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import { rowsOf, withAllExpanded } from '../../model/derive';
import { findPartsOf, fold, matchesIn, type CallLineOf, type FindPart } from '../../model/find';
import { applyEvents, createState } from '../../model/reduce';
import type { Cell, Row, RowId, TurnId } from '../../model/rows';
import { BASH_RESULT, builder, request, tool, type Builder } from '../../model/test-events';
import { splitPastedSegments } from '../../model/user-text';
import { AnswerActionsStore, Disclosures, sessionOfStoreKey } from '../context';
import { renderRow, storeWith } from '../rows/test-support';
import { FIND_PART, rangesIn, wordsOfScope } from './scope';
import { drawnText } from './test-support';
import { callLineOf, drawnWordsOf } from './words';

beforeEach(() => {
  act(() => useAttention.getState().applySnapshot([], TEST_MACHINE));
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
});

const NO_CALLS: CallLineOf = () => '';
// A row's controls and marks: its time and actions, a send's state, Reply, Show more and less, a chip, a copy control
const CHROME = '.transcript-user-line, .transcript-answer-actions, .transcript-peer-state, .transcript-peer-reply, .transcript-quiet-button, .transcript-chip, .transcript-line-mark, .transcript-command-mark, [data-streamdown="code-block-copy-button"]';
const at = '2026-12-02T10:00:00.000Z';
const hand = (id: string, fields: Record<string, unknown>) => ({ id: id as RowId, turnId: 't1' as TurnId, at, ...fields }) as unknown as Row;

interface Mounted { root: HTMLElement; row: Row; parts: FindPart[] }

// The row mounted as a transcript mounts it, with every disclosure its parts are wholly under open (find opens it before
// it goes to a match there).
function mount(row: Row, options: { storeKey?: string; lineOf?: CallLineOf; disclosures?: Disclosures; answerActions?: AnswerActionsStore } = {}): Mounted {
  const parts = findPartsOf(row, options.lineOf ?? NO_CALLS);
  const disclosures = options.disclosures ?? new Disclosures();
  for (const part of parts) if (part.opens !== null && !disclosures.isOpen(part.opens)) disclosures.toggle(part.opens);
  const view = renderRow(row, { storeKey: options.storeKey, disclosures, answerActions: options.answerActions });
  return { root: view.container.querySelector<HTMLElement>('.transcript-row')!, row, parts };
}
const scopeOf = (root: Element, scope: string) => [...root.querySelectorAll(`[${FIND_PART}]`)].find((element) => element.getAttribute(FIND_PART) === scope) ?? null;
const wordsOf = (mounted: Mounted, part: FindPart) => part.words ?? drawnWordsOf(mounted.row, mounted.root).get(part.scope) ?? '';

function holdsTheContract(mounted: Mounted, queries: string[]): void {
  expect(mounted.parts.length, 'a searched kind has parts').toBeGreaterThan(0);
  const drawn = [...mounted.root.querySelectorAll(`[${FIND_PART}]`)].map((scope) => scope.getAttribute(FIND_PART));
  expect(drawn, 'the row draws a scope for each part, in the parts’ order, and none else').toEqual(mounted.parts.map((part) => part.scope));
  const detached = drawnWordsOf(mounted.row, null);
  for (const part of mounted.parts) {
    const scope = scopeOf(mounted.root, part.scope);
    expect(scope, `the scope ${part.scope} is drawn`).not.toBeNull();
    const chrome = [...scope!.querySelectorAll(CHROME)].filter((element) => element.closest('[data-find-skip], [data-streamdown="code-block-actions"]') === null);
    expect(chrome.map((element) => element.outerHTML.slice(0, 80)), `${part.scope}: no chrome is read as words`).toEqual([]);
    const words = wordsOf(mounted, part);
    expect(wordsOfScope(scope!), `${part.scope}: the words counted are the words drawn`).toBe(words);
    if (part.words === null) expect(detached.get(part.scope), `${part.scope}: the detached drawing reads as the mounted one`).toBe(words);
    for (const query of queries) {
      const folded = fold(query).folded;
      const marked = rangesIn(scope!, folded);
      expect(marked.length, `${part.scope}, “${query}”: one range per counted match`).toBe(matchesIn(words, folded).length);
      expect(marked.map((range) => fold(drawnText(range)).folded)).toEqual(marked.map(() => folded));
    }
  }
}
const counted = (mounted: Mounted, query: string) => mounted.parts.reduce((sum, part) => sum + matchesIn(wordsOf(mounted, part), fold(query).folded).length, 0);
// One closed turn from `build`, its runs open; `open` cells opened too
async function callsOf(build: (b: Builder) => void, options: { end?: boolean } = {}) {
  const b = builder();
  b.turn('u1', 'Look around');
  build(b);
  if (options.end !== false) b.end(['u1']);
  const store = await storeWith(b.events);
  useTranscriptStore.getState().expandAll(store.key);
  return { store, b };
}
const lineFor = (key: string): CallLineOf =>
  callLineOf({ entry: useTranscriptStore.getState().entries[key], attention: useAttention.getState(), session: sessionOfStoreKey(key), variant: 'session' });
const holding = (rows: Row[], id: string) => rows.find((row) => row.id === id || (row.kind === 'group' && row.cells.some((cell) => cell.id === id)))!;
const cellIn = (row: Row, id: string): Cell => (row.kind === 'group' ? row.cells.find((cell) => cell.id === id)! : (row as Cell));

describe('a call’s line (decision 27, as corrected on 2026-12-02)', () => {
  it('a shell call whose description replaces its command: the command’s words count nothing', async () => {
    const { store } = await callsOf((b) => {
      b.toolUse('t1', 'Bash', { command: 'pnpm vitest --filter web', description: 'Run the web tests' });
      b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    });
    const mounted = mount(holding(store.rows(), 'cell:t1'), { storeKey: store.key, lineOf: lineFor(store.key) });
    holdsTheContract(mounted, ['vitest', 'web tests', 'the web']);
    expect(counted(mounted, 'vitest')).toBe(0);
    expect(counted(mounted, 'web tests')).toBe(1);
  });

  it('a file call drawn as a shortened suffix: a folder not drawn counts nothing, and each call counts by what it draws', async () => {
    const edit = (b: Builder, id: string, path: string) => {
      b.toolUse(id, 'Edit', { file_path: path, old_string: 'a', new_string: 'b' });
      b.result(id, 'ok', { structured: { filePath: path, oldString: 'a', newString: 'b', originalFile: 'a', structuredPatch: [], userModified: false, replaceAll: false } });
    };
    const run = await callsOf((b) => {
      edit(b, 'e1', '/repo/alpha/index.ts');
      edit(b, 'e2', '/repo/beta/index.ts');
    });
    const inRun = mount(holding(run.store.rows(), 'cell:e1'), { storeKey: run.store.key, lineOf: lineFor(run.store.key) });
    expect(inRun.row.kind).toBe('group');
    holdsTheContract(inRun, ['repo/', 'alpha/index', 'index.ts']);
    expect(counted(inRun, 'repo/')).toBe(0);
    expect(counted(inRun, 'alpha/index')).toBe(1);
    cleanup();
    const alone = await callsOf((b) => edit(b, 'e1', '/repo/alpha/index.ts'));
    const standing = mount(holding(alone.store.rows(), 'cell:e1'), { storeKey: alone.store.key, lineOf: lineFor(alone.store.key) });
    holdsTheContract(standing, ['alpha/index', 'index.ts']);
    expect(counted(standing, 'alpha/index')).toBe(0);
  });

  it('a call’s line whose words carry code marks: the marks count nothing', async () => {
    const { store } = await callsOf((b) => {
      b.toolUse('t1', 'Bash', { command: 'git status' });
      b.result('t1', 'clean', { structured: BASH_RESULT('clean') });
      b.toolUse('t2', 'Bash', { command: 'git log' }, 'msg-t2');
      b.result('t2', 'one', { structured: BASH_RESULT('one') });
    });
    const mounted = mount(holding(store.rows(), 'cell:t1'), { storeKey: store.key, lineOf: lineFor(store.key) });
    holdsTheContract(mounted, ['`git', 'git status', 'status`']);
    expect(counted(mounted, '`git')).toBe(0);
    expect(counted(mounted, 'git status')).toBe(1);
  });

  it('a failed call’s reason is searched, after its label', async () => {
    const { store } = await callsOf((b) => {
      b.toolUse('t1', 'Bash', { command: 'make build', description: 'Build it' });
      b.result('t1', 'missing header gauge.h\nmore', { isError: true, structured: { ...BASH_RESULT(''), stderr: 'missing header gauge.h' } });
    });
    const row = holding(store.rows(), 'cell:t1');
    expect(cellIn(row, 'cell:t1').error).toBeDefined();
    const mounted = mount(row, { storeKey: store.key, lineOf: lineFor(store.key) });
    holdsTheContract(mounted, ['gauge.h', 'build it', 'missing']);
    expect(counted(mounted, 'gauge.h')).toBeGreaterThan(0);
  });

  it('a call whose line and opened output both hold the query: one match, on the line, and no mark in the output', async () => {
    const { store } = await callsOf((b) => {
      b.toolUse('t1', 'Bash', { command: 'git grep needle-mark' });
      b.result('t1', 'needle-mark', { structured: BASH_RESULT('needle-mark') });
      b.toolUse('t2', 'Bash', { command: 'true' }, 'msg-t2');
      b.result('t2', '', { structured: BASH_RESULT('') });
    });
    useTranscriptStore.getState().toggleCell(store.key, 'cell:t1' as Cell['id']);
    const mounted = mount(holding(store.rows(), 'cell:t1'), { storeKey: store.key, lineOf: lineFor(store.key) });
    expect((mounted.root.textContent ?? '').split('needle-mark').length - 1, 'the opened output draws it too').toBeGreaterThan(1);
    holdsTheContract(mounted, ['needle-mark']);
    expect(counted(mounted, 'needle-mark')).toBe(1);
  });

  it('a call that waits for approval reads its waiting words, as its line draws them', async () => {
    let asked: SessionEvent | undefined;
    const { store } = await callsOf((b) => {
      b.toolUse('t1', 'Bash', { command: 'make check' });
      asked = b.emit('permission.requested', { requestId: request('rp'), toolUseId: tool('t1'), toolName: 'Bash', displayName: 'Bash', input: { command: 'make check' }, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
    }, { end: false });
    act(() => useAttention.getState().applySnapshot([itemFor(asked as RequestEvent, sessionOfStoreKey(store.key)!, { summary: 'Bash: make check' })], TEST_MACHINE));
    const mounted = mount(holding(store.rows(), 'cell:t1'), { storeKey: store.key, lineOf: lineFor(store.key) });
    expect(scopeOf(mounted.root, 'line:cell:t1')?.closest('[data-waiting]'), 'the line waits').not.toBeNull();
    holdsTheContract(mounted, ['waiting', 'make check', 'approval']);
    expect(counted(mounted, 'approval')).toBe(1);
  });

  it('a call alone in its run, held by a permission that names no call of its turn: what it is to do, as its line draws it', async () => {
    const { store } = await callsOf((b) => {
      b.toolUse('mk', 'Bash', { command: 'make check' }, 'm1', 0);
      b.toolUse('pane', 'mcp__maws__show_pane', { pane: 'browser' }, 'm1', 1); // a call that never joins a run: make check stands alone
    }, { end: false });
    const session = sessionOfStoreKey(store.key)!;
    const elsewhere = item(session, 'permission', at, { request: { requestId: 'req-term' as never, toolUseId: 'toolu_terminal' as never, taskId: null, agentId: null } });
    act(() => useAttention.setState({ bySession: new Map([[session, [elsewhere]]]) }));
    const row = holding(store.rows(), 'cell:mk');
    expect(row.kind).toBe('cell');
    const mounted = mount(row, { storeKey: store.key, lineOf: lineFor(store.key) });
    expect(mounted.root.querySelector('[data-held]'), 'the line is held').not.toBeNull();
    const words = wordsOf(mounted, mounted.parts[0]);
    expect(words).toBe('Run make check');
    holdsTheContract(mounted, ['run make', 'make check', 'running']);
    expect(counted(mounted, 'make check')).toBe(1);
    expect(counted(mounted, 'running')).toBe(0);
  });

  it('a call auto mode blocked reads what the rule says of it, from the store’s rows', async () => {
    const store = await storeWith(journalToEvents(loadUxwaveJournal('u1-hard-seeded-1')));
    useTranscriptStore.getState().expandAll(store.key);
    const blocked = store.rows().filter((row): row is Extract<Row, { kind: 'cell' }> => row.kind === 'cell' && row.classification.denial?.kind === 'automode-blocked');
    expect(blocked).toHaveLength(2);
    const lines = blocked.map((row) => {
      const mounted = mount(row, { storeKey: store.key, lineOf: lineFor(store.key) });
      holdsTheContract(mounted, ['approved', 'blocked again', 'curl']);
      const words = wordsOf(mounted, mounted.parts[0]);
      cleanup();
      return words;
    });
    expect(lines.map((line) => line.endsWith('· approved') || line.startsWith('Auto mode blocked again'))).toEqual([true, true]);
  });
});

describe('a message’s and a notice’s line (decision 27: the line’s preview counts once, in what it opens onto)', () => {
  const message = (fields: Record<string, unknown> = {}) =>
    hand('m1', { kind: 'agent_message', direction: 'from_child', from: null, to: null, flow: 'in', text: 'Gauge readings are in', body: 'Gauge readings are in.\nNorth offset 0.42 mm, south 0.03 mm.', ...fields });

  it('a message: its words are counted once, in its body, and its line is no scope', () => {
    const mounted = mount(message());
    holdsTheContract(mounted, ['gauge readings', 'south 0.03', 'offset']);
    expect(counted(mounted, 'gauge readings')).toBe(1);
    expect(mounted.root.querySelector('.transcript-peer-line-of')!.querySelector(`[${FIND_PART}]`)).toBeNull();
  });

  // Closed, the row leaves out the address its line has said already, so what it draws is not what find counts
  it('a message that opens with an address: a scope only once it is open and drawn whole', () => {
    const row = message({ body: '@bench the gauge readings are in' });
    const closed = renderRow(row).container;
    expect([closed.querySelector('.transcript-peer-body')?.textContent, closed.querySelector(`[${FIND_PART}]`)]).toEqual(['the gauge readings are in', null]);
    cleanup();
    const mounted = mount(row);
    holdsTheContract(mounted, ['@bench', 'gauge readings']);
    expect(counted(mounted, '@bench')).toBe(1);
  });

  it('a hand-back: its report is what is searched', () => {
    const mounted = mount(message({ report: 'The report: three gauges checked.' }));
    holdsTheContract(mounted, ['three gauges', 'gauge readings']);
    expect(counted(mounted, 'gauge readings')).toBe(0);
    expect(counted(mounted, 'three gauges')).toBe(1);
  });

  it('a message from another session: its send state and its Reply are never marked', () => {
    const peer = { sender: { name: 'bench', address: 'bench@lab', session: null, owners: null }, recipient: null, body: 'Reply when the reply is ready', preview: 'Reply when the reply is ready', summary: null, replyTo: 'bench@lab', result: 'sent', resultText: null };
    const mounted = mount(message({ direction: 'between', peer }));
    expect(mounted.root.querySelector('.transcript-peer-reply')).not.toBeNull();
    holdsTheContract(mounted, ['reply', 'sent']);
    expect(counted(mounted, 'reply')).toBe(2);
  });

  it('a notice: its whole sentence and its detail', () => {
    const notice = hand('n1', { kind: 'notice', class: 'task', outcome: 'completed', text: 'Gauge sweep finished', durationMs: 65_000, detail: 'Swept 12 gauges; 2 out of range.', taskId: null, toolUseId: null, outputFile: null });
    const mounted = mount(notice);
    holdsTheContract(mounted, ['gauge', '1m 05s', 'out of range']);
    expect(counted(mounted, 'gauge')).toBe(2);
  });
});

describe('a part drawn through markdown, read from the row’s own drawing', () => {
  it('a bubble with a pasted block: its text and the block’s text; its time, Copy and Edit are never marked', () => {
    const split = splitPastedSegments('Please check the gauge table\n\nnorth 0.42\nsouth 0.03\nwest 0.11\n\nand copy the edit back');
    // the composer's pasted-content rule decides which text becomes a block; a block is here either way
    const pasted = split.attachments.length > 0 ? split : { text: 'Please check the gauge table\n[Pasted text #1 +3 lines]\nand copy the edit back', attachments: [{ kind: 'text', name: 'Pasted text #1', bytes: 30, dataUrl: null, mediaType: 'text/plain', text: 'north 0.42\nsouth 0.03\nwest 0.11' }], placeholders: [29] };
    const bubble = hand('u1', { kind: 'user', messageUuid: 'u-1' as MessageUuid, text: pasted.text, attachments: pasted.attachments, placeholders: pasted.placeholders, lines: 3, editable: true, steer: false, dropped: false });
    const mounted = mount(bubble);
    expect(mounted.parts.map((part) => part.scope)).toEqual(['text:0', 'pasted:1', 'text:1']);
    holdsTheContract(mounted, ['gauge', 'south 0.03', 'copy', 'edit']);
    expect(counted(mounted, 'south 0.03')).toBe(1);
    const clock = mounted.root.querySelector('.transcript-user-line-actions > span')!.textContent!;
    expect(counted(mounted, clock), `the time, ${clock}`).toBe(0);
    expect(counted(mounted, 'copy')).toBe(1); // the words “copy the edit back”, not the line’s Copy
    expect(counted(mounted, 'edit')).toBe(1);
  });

  it('a message of several comments: each comment that has words, by itself; its chips are not searched', () => {
    const anchor = { kind: 'none', label: 'Gauge panel' };
    const comments = hand('u2', { kind: 'user', messageUuid: 'u-2' as MessageUuid, text: '', attachments: [], placeholders: [], lines: 3, editable: true, steer: false, dropped: false,
      comments: [{ anchor, text: 'The north gauge reads high' }, { anchor, text: '  ' }, { anchor, text: 'and the **south gauge** low' }] });
    const mounted = mount(comments);
    expect(mounted.parts.map((part) => part.scope)).toEqual(['comment:0', 'comment:2']);
    holdsTheContract(mounted, ['gauge', 'gauge panel', 'south gauge low', 'high and']);
    expect(counted(mounted, 'gauge')).toBe(2);
    expect(counted(mounted, 'gauge panel')).toBe(0);
    expect(counted(mounted, 'high and')).toBe(0);
  });

  it('an answer with a table, a fence, a link and a message the presenter draws: the tag and the message’s label count nothing, nor the link’s target, nor the action row', () => {
    const markdown = [
      'Read the [gauge docs](https://example.test/only-the-target) and the **gauge** `notes`.',
      '',
      '| Gauge | Offset |',
      '|---|---|',
      '| north gauge | 0.42 |',
      '',
      '```ts',
      'const gauge = readGauge();',
      '```',
      '',
      '<message>The gauge is fixed.</message>',
    ].join('\n');
    const answer = hand('a1', { kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown, live: false, phase: 'answer', model: null });
    const actions = new AnswerActionsStore();
    actions.publish(new Map([[answer.id, { turnId: 't1' as TurnId, rewindTo: null, fork: false }]]));
    const mounted = mount(answer, { answerActions: actions });
    expect(mounted.root.querySelector('.owner-message-ink'), 'the presenter draws the message').not.toBeNull();
    expect(mounted.root.querySelector('.transcript-answer-actions'), 'the action row is drawn').not.toBeNull();
    holdsTheContract(mounted, ['gauge', 'message', '<message>', 'only-the-target', 'copy', 'docs and the gauge notes', 'const gauge']);
    expect(counted(mounted, 'gauge')).toBe(7); // the link's words, the bold one, the table's two, the fence's two (readGauge) and the message's
    expect(counted(mounted, 'message')).toBe(0);
    expect(counted(mounted, 'only-the-target')).toBe(0);
    expect(counted(mounted, 'copy')).toBe(0);
    expect(counted(mounted, 'docs and the gauge notes')).toBe(1);
  });

  it('commentary and a cut reply: their text, and a cut reply’s note is not', () => {
    const commentary = mount(hand('a2', { kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'Checking the *north* gauge first.', live: false, phase: 'commentary', model: null }));
    holdsTheContract(commentary, ['north gauge', 'checking']);
    expect(counted(commentary, 'north gauge')).toBe(1);
    cleanup();
    const cut = mount(hand('a3', { kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'The gauge was kept partway', live: false, phase: 'answer', model: null, cut: true, partway: true }));
    holdsTheContract(cut, ['gauge', 'not kept', 'partway']);
    expect(counted(cut, 'not kept')).toBe(0);
    expect(counted(cut, 'partway')).toBe(1);
  });

  it('a message tool’s message: its text, and not its label', () => {
    const mounted = mount(hand('h1', { kind: 'to_human', toolUseId: 'toolu_h', text: 'The message: two gauges need a look.', pending: false }));
    holdsTheContract(mounted, ['message', 'two gauges']);
    expect(counted(mounted, 'message')).toBe(1);
    expect(counted(mounted, 'two gauges')).toBe(1);
  });
});

describe('the detached drawing (Interfaces §J)', () => {
  it('draws each read kind in its own inert document, touching the window’s document not at all', () => {
    const rows = [
      hand('h2', { kind: 'to_human', toolUseId: 'toolu_h2', text: 'The gauge is fixed.', pending: false }),
      hand('c2', { kind: 'local_command', messageUuid: null, text: '## Context\n\nThe gauge uses **12k** tokens', run: { command: 'context', args: '' } }),
      hand('a4', { kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'The gauge is <message>fixed</message>.', live: false, phase: 'answer', model: null }),
      hand('u3', { kind: 'user', messageUuid: 'u-3' as MessageUuid, text: 'Look at the gauge', attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false }),
    ];
    const created = vi.spyOn(document, 'createElement');
    const words = rows.map((row) => [...drawnWordsOf(row, null).values()].join(' | '));
    expect(created).not.toHaveBeenCalled();
    created.mockRestore();
    expect(words.every((text) => text.toLowerCase().includes('gauge')), words.join(' / ')).toBe(true);
  });
});

describe('a command’s output, each drawing (decision 4: one text in both states)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de';
  type CommandRow = Extract<Row, { kind: 'local_command' }>;
  const commandRows = (events: SessionEvent[]): CommandRow[] => rowsOf(withAllExpanded(applyEvents(createState(null, null), events))).filter((row): row is CommandRow => row.kind === 'local_command');

  it('/context, drawn as markdown and closed: `### MCP Tools` counts nothing, MCP Tools counts, and words below the clamp count', () => {
    const context = commandRows(journalToEvents(loadUxwaveJournal('u3-commands-r1'))).find((row) => row.text.includes('### MCP Tools'))!;
    const mounted = mount(context);
    expect(mounted.parts).toEqual([{ target: context.id, scope: 'output', words: null, opens: null }]);
    holdsTheContract(mounted, ['### MCP Tools', 'MCP Tools', 'Autocompact buffer', 'free space']);
    expect(counted(mounted, '### MCP Tools')).toBe(0);
    expect(counted(mounted, 'MCP Tools')).toBeGreaterThan(0);
    expect(counted(mounted, 'Autocompact buffer')).toBe(1);
    const closed = counted(mounted, 'MCP Tools');
    cleanup();
    const disclosures = new Disclosures();
    disclosures.toggle(`line:${context.id}`);
    const opened = mount(context, { disclosures });
    expect(opened.root.querySelector('.transcript-command .transcript-quiet-button')?.textContent).toBe('Show less');
    holdsTheContract(opened, ['show less', 'MCP Tools']);
    expect(counted(opened, 'show less')).toBe(0);
    expect(counted(opened, 'MCP Tools'), 'the same words open as closed').toBe(closed);
  });

  it('a terminal’s /context grid, drawn preformatted: its own text', async () => {
    const text = readFileSync(join(FIXTURE_DIR, 'uxwave', 'u3-terminal-commands-r1.transcript.jsonl'), 'utf8');
    const rows = text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as JsonObject).filter((row) => typeof row.uuid === 'string');
    const grid = commandRows(await freshSource(rows, SESSION, subagentLookupOf([])).snapshot()).find((row) => row.plain === true && row.text.startsWith('Context Usage'))!;
    const mounted = mount(grid);
    expect(mounted.parts[0].words).toBe(grid.text);
    holdsTheContract(mounted, ['tokens', 'free space', 'context usage', '⛁ ⛀']);
    expect(counted(mounted, 'tokens')).toBeGreaterThan(0);
  });
});
