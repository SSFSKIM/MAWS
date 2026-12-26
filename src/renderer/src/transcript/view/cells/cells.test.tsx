// Cells and cell detail (C6 M4): the collapsed line, the disclosure through the store, each detail variant with the
// mockup's actions, and the safeguard verdict, which appears in detail only (§19), never on the line.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessibleText } from '../../../test-support/accessible-text';
import { loadJournal, loadUxwaveJournal } from '../../../../../../test/support/fixtures';
import { reviewsOf } from '../../../tools/session-info/lane';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import { aloneInRun, runOfOne } from '../../model/groups';
import { cellId } from '../../model/keys';
import type { Cell, Row } from '../../model/rows';
import { BASH_RESULT, builder, tool, type Builder } from '../../model/test-events';
import { renderRow, storeWith } from '../rows/test-support';
import { readFileSync } from 'node:fs'; // UX wave U1c
import { join } from 'node:path';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { ChainFollower } from '../../../../../engine-host/fs/chain-follower';
import { FIXTURE_DIR } from '../../../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../../../test/support/memory-reader';

afterEach(cleanup);

// Board ticket 852: a run of one opens straight to its call's detail, so a call that draws as one is read where its own
// line is drawn, in its run opened
const asCallRow = (row: Row): Row => (row.kind === 'cell' && aloneInRun(row) ? { ...runOfOne(row), expanded: true } : row);
const rowHolding = (rows: Row[], id: string) => asCallRow(rows.find((row) => row.id === id || (row.kind === 'group' && row.cells.some((cell) => cell.id === id)))!);

// One closed turn from `build`, every turn and group expanded and the named cell's detail open; renders the row that
// holds that cell.
async function expandedCell(build: (b: Builder) => void, id: string) {
  const b = builder();
  b.turn('u1');
  build(b);
  b.end(['u1']);
  const store = await storeWith(b.events);
  const state = useTranscriptStore.getState();
  state.expandAll(store.key);
  state.toggleCell(store.key, id as Cell['id']);
  const row = rowHolding(store.rows(), id);
  const view = renderRow(row, { storeKey: store.key });
  const cell = view.container.querySelector<HTMLElement>(`[data-cell-id="${id}"]`)!;
  return { ...view, store, cell, line: cell.querySelector('button')! };
}

// UX wave U4a (decision 33; Interfaces C): the line of a call the engine moved to the background reads the model's
// "Moved …" label, a shell call's description notwithstanding.
describe('a call the engine moved to the background', () => {
  async function lineAt(name: string, seq: number, toolUseId: string) {
    const store = await storeWith(journalToEvents(loadUxwaveJournal(name).filter((row) => row.seq <= seq)));
    useTranscriptStore.getState().expandAll(store.key);
    const id = cellId.tool(tool(toolUseId));
    const view = renderRow(rowHolding(store.rows(), id), { storeKey: store.key });
    return view.container.querySelector<HTMLElement>(`[data-cell-id="${id}"] > .transcript-cell-line`)!;
  }

  it('a moved shell call (u4p1-a-seeded-1) reads “Moved `<command>` to the background after …” while it runs (50) and once its task ends (204)', async () => {
    for (const seq of [50, 204]) {
      const line = await lineAt('u4p1-a-seeded-1', seq, 'toolu_01UK719ATPuRjLtWeTEn9rZ1');
      expect(line.textContent).toMatch(/^Moved node wait\.cjs a1 40 to the background after [\dhms ]+$/);
      expect(line.querySelector('code')?.textContent).toBe('node wait.cjs a1 40');
      cleanup();
    }
  });
});

// UX wave U2 (O-49; the U2a document, M3, Interfaces §D, acceptance 11): what a shell row reads, by its status,
// with no description, and where Desktop's rule refuses the command. Invented commands.
describe('the shell row', () => {
  const lineOf = async (input: Record<string, unknown>, outcome: 'done' | 'error' | 'none') => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', input);
    if (outcome !== 'none') b.result('t1', outcome === 'done' ? 'ok' : 'Exit code 2\nmake: no rule to make target', { isError: outcome === 'error', structured: BASH_RESULT('ok') });
    const store = await storeWith(b.events);
    useTranscriptStore.getState().expandAll(store.key);
    const row = rowHolding(store.rows(), 'cell:t1');
    const view = renderRow(row, { storeKey: store.key });
    const cell = view.container.querySelector<HTMLElement>('[data-cell-id="cell:t1"]')!;
    return { label: cell.querySelector('.transcript-cell-label')!, code: cell.querySelector('.transcript-cell-label code')?.textContent ?? null };
  };

  it('with no description: the verb and the short form, running, done and failed', async () => {
    expect(await lineOf({ command: 'cd /repo && pnpm test --watch' }, 'none')).toMatchObject({ code: 'pnpm test…' });
    expect((await lineOf({ command: 'pnpm test' }, 'none')).label.textContent).toBe('Running pnpm test');
    expect((await lineOf({ command: 'pnpm test' }, 'done')).label.textContent).toBe('Ran pnpm test');
    expect((await lineOf({ command: 'make build' }, 'error')).label.textContent).toBe('Run make build no rule to make target');
  });

  it('where the rule refuses the command: the verb and `a command`, with no code', async () => {
    for (const [outcome, words] of [['none', 'Running a command'], ['done', 'Ran a command']] as const) {
      const { label, code } = await lineOf({ command: './deploy.sh production' }, outcome);
      expect([label.textContent, code]).toEqual([words, null]);
    }
    const failed = await lineOf({ command: 'export TOKEN=abc' }, 'error');
    expect(failed.label.querySelector('.transcript-reason')?.textContent).toBe('no rule to make target');
    expect(failed.label.textContent).toBe('Run a command no rule to make target');
  });
});

describe('shell detail', () => {
  // The word cut (T18, T22): the copy controls are glyphs named by their words, the command's and the output's beside
  // what they copy, Copy all in the footer; a successful command's footer is its time alone
  it('shows the command, cwd, output and the footer’s time, with the three copy glyphs', async () => {
    const { cell } = await expandedCell((b) => {
      b.toolUse('t1', 'Bash', { command: 'bun test src/sidebar', cwd: '/w/sidebar-drag' });
      b.tick(3200);
      b.result('t1', ' 18 pass\n  0 fail', { structured: BASH_RESULT(' 18 pass\n  0 fail') });
    }, 'cell:t1');
    const detail = within(cell);
    expect(detail.getByText('$ bun test src/sidebar')).toBeDefined();
    expect(cell.textContent).toContain('/w/sidebar-drag');
    expect(cell.querySelector('pre')?.textContent).toContain('18 pass');
    expect(cell.querySelector('.transcript-shell-footer')?.textContent).toBe('3s');
    expect(cell.textContent).not.toContain('Exit code');
    for (const name of ['Copy command', 'Copy output', 'Copy all']) expect(detail.getByRole('button', { name }).textContent).toBe('');
    expect(accessibleText(cell)).not.toMatch(/Copy (command|output|all)/);
    expect(cell.querySelector('.transcript-shell-heading')!.contains(detail.getByRole('button', { name: 'Copy command' }))).toBe(true);
    expect(cell.querySelector('.transcript-shell-output')!.contains(detail.getByRole('button', { name: 'Copy output' }))).toBe(true);
    expect(cell.querySelector('.transcript-shell-footer')!.contains(detail.getByRole('button', { name: 'Copy all' }))).toBe(true);
    expect(detail.queryByRole('button', { name: 'Open full log' })).toBeNull(); // nothing was cut
  });

  it('each copy glyph shows its word on keyboard focus and copies its part', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { cell } = await expandedCell((b) => {
      b.toolUse('t1', 'Bash', { command: 'ls', cwd: '/w/elsewhere' });
      b.tick(1000);
      b.result('t1', 'a.ts', { structured: BASH_RESULT('a.ts') });
    }, 'cell:t1');
    for (const [name, copied] of [['Copy command', 'ls'], ['Copy output', 'a.ts'], ['Copy all', '$ ls\ncwd /w/elsewhere\na.ts\n1s']] as const) {
      const glyph = within(cell).getByRole('button', { name });
      act(() => glyph.focus());
      expect(screen.getByRole('tooltip').textContent).toBe(name);
      fireEvent.click(glyph);
      expect(writeText).toHaveBeenLastCalledWith(copied);
    }
  });

  // The word cut (T19): the long command's toggle in short
  it('a command longer than eight lines folds under Show more and opens to Show less', async () => {
    const { cell } = await expandedCell((b) => {
      b.toolUse('t1', 'Bash', { command: Array.from({ length: 9 }, (_, i) => `echo ${i}`).join('\n') });
      b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    }, 'cell:t1');
    const more = within(cell).getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(within(cell).getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('a failing command reads its exit code, and output over 64 KB shows its head, tail and the omitted marker, with Open full log', async () => {
    const big = `${'a'.repeat(40 * 1024)}MIDDLE${'z'.repeat(40 * 1024)}`;
    const { cell, actions } = await expandedCell((b) => {
      b.toolUse('t1', 'Bash', { command: 'make' });
      b.result('t1', `Exit code 2\n${big}`, { isError: true });
    }, 'cell:t1');
    expect(cell.querySelector('.transcript-shell-heading > .transcript-shell-exit')?.textContent).toBe('exit 2'); // beside the command
    const output = cell.querySelector('pre')!.textContent!;
    expect(output).not.toContain('MIDDLE');
    expect(output).toMatch(/\d+ KB omitted/);
    fireEvent.click(within(cell).getByRole('button', { name: 'Open full log' }));
    expect(actions.openFullLog).toHaveBeenCalledWith(expect.objectContaining({ id: 'cell:t1' }));
  });
});

describe('edit detail', () => {
  it('renders the hunks as diff lines with line numbers and add and del lines, and the path opens the file', async () => {
    const hunk = { oldStart: 42, oldLines: 2, newStart: 42, newLines: 3, lines: [' const rect = row.getBoundingClientRect();', '-setTarget(id);', '+const edge = y < mid;', '+setTarget({ id, edge });', 'return;'] }; // the last line unprefixed (seen in a synthetic journal): context, whole
    const { cell, actions, store } = await expandedCell((b) => {
      b.toolUse('t1', 'Edit', { file_path: '/p/src/drag.ts', old_string: 'setTarget(id);', new_string: 'x' });
      b.result('t1', 'ok', { structured: { filePath: '/p/src/drag.ts', structuredPatch: [hunk] } });
      b.toolUse('t2', 'Bash', { command: 'ls' });
      b.result('t2', 'a', { structured: BASH_RESULT('a') });
    }, 'cell:t1');
    const lines = [...cell.querySelectorAll<HTMLElement>('[data-diff]')];
    expect(lines.map((line) => line.dataset.diff)).toEqual(['context', 'del', 'add', 'add', 'context']);
    expect(lines.map((line) => line.querySelector('[data-line-number]')?.textContent)).toEqual(['42', '43', '43', '44', '45']);
    expect(lines[4].textContent).toContain('return;');
    expect(lines[1].textContent).toContain('setTarget(id);');
    fireEvent.click(within(cell).getByRole('button', { name: '/p/src/drag.ts' }));
    expect(actions.openFile).toHaveBeenCalledWith('/p/src/drag.ts', 42, store.key);
  });
});

describe('read detail', () => {
  it('lists path chips that open the file at the first line of its range', async () => {
    const { cell, actions, store } = await expandedCell((b) => {
      b.toolUse('t1', 'Read', { file_path: '/p/a.ts', offset: 10, limit: 5 });
      b.result('t1', '10\tconst a = 1;');
      b.toolUse('t2', 'Read', { file_path: '/p/b.ts' });
      b.result('t2', '1\tconst b = 2;');
      b.toolUse('t3', 'Bash', { command: 'ls' });
      b.result('t3', 'a', { structured: BASH_RESULT('a') });
    }, cellId.tool(tool('t1')));
    const chips = within(cell.querySelector('.transcript-cell-detail') as HTMLElement).getAllByRole('button', { name: /\.ts/ });
    expect(chips.map((chip) => chip.textContent)).toEqual(['a.ts:10–14']);
    fireEvent.click(chips[0]);
    expect(actions.openFile).toHaveBeenCalledWith('/p/a.ts', 10, store.key);
    expect(cell.textContent).not.toContain('const b = 2;');
  });
});

describe('mcp detail', () => {
  it('shows its fields and its text as markdown, and the data as sent only once asked for', async () => {
    const { cell } = await expandedCell((b) => {
      b.toolUse('t1', 'mcp__docs__search', { query: 'virtual' });
      b.result('t1', [{ type: 'text', text: 'Found **two** pages' }]);
      b.toolUse('t2', 'Bash', { command: 'ls' });
      b.result('t2', 'a', { structured: BASH_RESULT('a') });
    }, 'cell:t1');
    expect(cell.querySelector('[data-streamdown="strong"]')?.textContent).toBe('two');
    expect(cell.querySelector('.transcript-field')?.textContent).toBe('Queryvirtual');
    expect(cell.textContent).not.toContain('"query"');
    const raw = within(cell).getByRole('button', { name: 'Raw data' });
    expect(raw.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(raw);
    expect(raw.getAttribute('aria-expanded')).toBe('true');
    expect(cell.querySelector('.transcript-raw pre')?.textContent).toContain('"query": "virtual"');
  });
});

describe('the 64 KB DOM cap on every detail output branch', () => {
  const withLs = (b: Builder) => {
    b.toolUse('t9', 'Bash', { command: 'ls' });
    b.result('t9', 'a', { structured: BASH_RESULT('a') });
  };

  it('MCP blocks whose aggregate exceeds the cap show their head and tail around one marker, with Open full log', async () => {
    const blocks = Array.from({ length: 12 }, (_, i) => ({ type: 'text', text: `BLOCK${i}: ${'x'.repeat(10 * 1024)}` }));
    const { cell, actions } = await expandedCell((b) => {
      b.toolUse('t1', 'mcp__docs__search', { query: 'q' });
      b.result('t1', blocks);
      withLs(b);
    }, 'cell:t1');
    const text = cell.textContent ?? '';
    // 32 KB of head (three blocks) and 16 KB of tail (one), the marker between them.
    const shown = blocks.map((_, i) => `BLOCK${i}:`).filter((name) => text.includes(name));
    expect(shown).toEqual(['BLOCK0:', 'BLOCK1:', 'BLOCK2:', 'BLOCK11:']);
    expect(text.indexOf('BLOCK2:')).toBeLessThan(text.search(/\d+ KB omitted/));
    expect(text.search(/\d+ KB omitted/)).toBeLessThan(text.indexOf('BLOCK11:'));
    expect(text.length).toBeLessThan(80 * 1024);
    expect(cell.querySelectorAll('[data-omitted]')).toHaveLength(1);
    expect(text).toContain('80 KB omitted');
    fireEvent.click(within(cell).getByRole('button', { name: 'Open full log' }));
    expect(actions.openFullLog).toHaveBeenCalledWith(expect.objectContaining({ id: 'cell:t1' }));
  });

  it('an oversized structuredPatch shows its head and tail lines around N lines omitted, with Open full log', async () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `+const line${i} = ${'y'.repeat(30)};`);
    const hunk = { oldStart: 1, oldLines: 0, newStart: 1, newLines: lines.length, lines };
    const { cell, actions } = await expandedCell((b) => {
      b.toolUse('t1', 'Write', { file_path: '/p/big.ts', content: 'x' });
      b.result('t1', 'ok', { structured: { type: 'create', filePath: '/p/big.ts', structuredPatch: [hunk], originalFile: null } });
      withLs(b);
    }, 'cell:t1');
    const rendered = Array.from(cell.querySelectorAll('[data-diff]'));
    expect(rendered.length).toBeLessThan(lines.length);
    const numbers = rendered.map((line) => Number(line.querySelector('[data-line-number]')!.textContent));
    const gap = numbers.findIndex((n, i) => i > 0 && n !== numbers[i - 1] + 1);
    expect(numbers[0]).toBe(1); // the head from the first line
    expect(numbers.at(-1)).toBe(lines.length); // the tail to the last, numbered where it is in the file
    expect(gap).toBeGreaterThan(numbers.length / 2); // a head twice the tail
    const marker = cell.querySelector('[data-omitted]')!;
    expect(marker.textContent).toContain(`${lines.length - rendered.length} lines omitted`);
    expect(rendered[gap - 1].compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(marker.compareDocumentPosition(rendered[gap]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(cell).getByRole('button', { name: 'Open full log' }));
    expect(actions.openFullLog).toHaveBeenCalledWith(expect.objectContaining({ id: 'cell:t1' }));
  });
});

describe('safeguard verdict (§19)', () => {
  it('a flagged verdict reads flagged; an unreviewed call reads not reviewed only in a turn auto mode reviewed', async () => {
    const reviewed = (b: Builder) => {
      b.toolUse('t1', 'Bash', { command: 'curl x' });
      b.result('t1', 'ok', { structured: BASH_RESULT('ok'), safeguard: 'flagged' });
      b.toolUse('t2', 'Bash', { command: 'ls' });
      b.result('t2', 'a', { structured: BASH_RESULT('a') });
    };
    const flagged = await expandedCell(reviewed, 'cell:t1');
    expect(flagged.cell.textContent).toContain('Auto mode · flagged');
    expect(flagged.line.textContent).not.toMatch(/auto|flag/i);
    cleanup();
    const unreviewed = await expandedCell(reviewed, 'cell:t2');
    expect(unreviewed.cell.textContent).toContain('Auto mode · not reviewed');
    cleanup();
    const plain = await expandedCell((b) => {
      b.toolUse('t1', 'Bash', { command: 'ls' });
      b.result('t1', 'a', { structured: BASH_RESULT('a') });
      b.toolUse('t2', 'Bash', { command: 'pwd' });
      b.result('t2', '/', { structured: BASH_RESULT('/') });
    }, 'cell:t1');
    expect(plain.cell.textContent).not.toMatch(/auto mode/i);
  });
});

// The actual skipped entry must stay visibly distinct from a completed review.
it('labels plan-outcomes seq 120 as skipped, not reviewed', async () => {
  const store = await storeWith(journalToEvents(loadJournal('pass3', 'plan-outcomes')));
  expect(reviewsOf(useTranscriptStore.getState().entries[store.key]?.state)).toEqual({ evaluated: 0, flagged: 0 });
  const id = 'cell:toolu_01MmVYiQCVuXfxjFDLabEtVL' as Cell['id'];
  useTranscriptStore.getState().expandAll(store.key);
  useTranscriptStore.getState().toggleCell(store.key, id);
  const view = renderRow(rowHolding(store.rows(), id), { storeKey: store.key });
  expect(view.container.querySelector('[data-verdict="skipped"]')?.textContent).toBe('Auto mode · review skipped');
});

// UX wave U1c, M2 (the U1c document, Design 1 and 3, Interfaces §D's label half; Acceptance 2 and 16's label): a
// blocked row's line reads what the rule says of it, from the store's rows, and the copied label stays the row's base
// words. Over probe U1's recording of a rule that always denies: the first block approved, the retry's blocked again.
describe('a call auto mode blocked', () => {
  const CURL = 'curl -s -o marker-1.txt "https://example.com/?maws-probe-marker-1"';
  it('u1-hard-seeded-1: the first row reads “· approved”, the retry’s “Auto mode blocked again”, each from the store’s rows', async () => {
    const store = await storeWith(journalToEvents(loadUxwaveJournal('u1-hard-seeded-1')));
    useTranscriptStore.getState().expandAll(store.key);
    const blocked = store.rows().filter((row): row is Extract<Row, { kind: 'cell' }> => row.kind === 'cell' && row.classification.denial?.kind === 'automode-blocked');
    expect(blocked.map((cell) => cell.label), 'the base words, which a copy carries').toEqual([`Auto mode blocked: \`${CURL}\``, `Auto mode blocked: \`${CURL}\``]);
    const lines = blocked.map((cell) => {
      const view = renderRow(cell, { storeKey: store.key });
      const line = view.container.querySelector<HTMLElement>(`[data-cell-id="${cell.id}"] > .transcript-cell-line`)!;
      const read = { text: line.textContent, code: line.querySelector('code')?.textContent };
      view.unmount();
      return read;
    });
    expect(lines).toEqual([{ text: `Auto mode blocked: ${CURL} · approved`, code: CURL }, { text: `Auto mode blocked again: ${CURL}`, code: CURL }]);
  });

  // M2's review (fix 1): the stand-in is shown nowhere, the opened row included. Probe E's recorded block, from its
  // journal and from its transcript file (L35), opened: the command, and none of the engine's text to the model.
  it('u1c-e-1, opened: the detail draws the command and not the engine’s refusal text, live and from the file', async () => {
    const fromFile = async (): Promise<SessionEvent[]> => {
      const events: SessionEvent[] = [];
      const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(FIXTURE_DIR, 'uxwave', 'u1c-e-1.transcript.jsonl'))), '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
      await follower.start();
      follower.stop();
      return events;
    };
    for (const [route, events] of [['live', journalToEvents(loadUxwaveJournal('u1c-e-1'))], ['file', await fromFile()]] as const) {
      const store = await storeWith(events);
      useTranscriptStore.getState().expandAll(store.key);
      const id = cellId.tool(tool('toolu_01WmFgn3LChVZ6HCzR6BSi21'));
      useTranscriptStore.getState().toggleCell(store.key, id);
      const view = renderRow(rowHolding(store.rows(), id), { storeKey: store.key });
      const cell = view.container.querySelector<HTMLElement>(`[data-cell-id="${id}"]`)!;
      expect(cell.hasAttribute('data-expanded'), route).toBe(true);
      expect(cell.querySelector('.transcript-shell-command')?.textContent, route).toBe(`$ ${CURL}`);
      expect(cell.textContent, route).not.toContain('it gave no explanation');
      expect(cell.textContent, route).not.toContain('Permission for this action was denied');
      view.unmount();
    }
  });
});
