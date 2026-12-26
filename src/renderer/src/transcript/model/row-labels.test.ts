// UX wave U2 (l6-artifacts-12, O-49; the U2a document, M3, Interfaces §D, decisions 13 and 14, acceptance 10 and 11):
// what a row reads, through the reducer and the derivation: an artifact call names what it did to which artifact, by
// the title a result in the loaded transcript gave it; a failed call carries the first line of its error; a stopped
// call names its short command or its artifact. Every title, handle, command and message is invented.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import type { Cell, Row } from './rows';
import { BASH_RESULT, builder, type Builder } from './test-events';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;
const drawn = (events: SessionEvent[]): Row[] => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));
const cellsOf = (rows: Row[]): Cell[] => rows.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []));
const cellOf = (b: Builder, id: string): Cell => cellsOf(drawn(b.events)).find((cell) => cell.toolUseId === id)!;
const groupsOf = (b: Builder) => drawn(b.events).filter((row): row is RowOf<'group'> => row.kind === 'group');
const dividersOf = (b: Builder) => drawn(b.events).filter((row): row is RowOf<'divider'> => row.kind === 'divider');

const MAWS = (tool: string) => `mcp__maws__${tool}`;
const MEMO_ID = '5b0c6c1e-7d2a-4c8e-9f10-2a3b4c5d6e7f';
const json = (value: unknown) => [{ type: 'text', text: JSON.stringify(value, null, 2) }];
const IMAGE = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };

// A read that names the memo by its handle, its id and its title, as the host answers one
const readMemo = (b: Builder, id = 'r0') => {
  b.toolUse(id, MAWS('artifact_read'), { artifact: 'q3-memo' });
  b.result(id, json({ status: 'read', artifactId: MEMO_ID, kind: 'document', title: 'Q3 memo', revision: 4, handle: 'q3-memo', versions: [] }));
};

describe('an artifact call names what it did to which artifact', () => {
  // [tool, input, done, running, failed]
  const forms: [string, Record<string, unknown>, string, string, string][] = [
    ['artifact_edit', { artifact: 'q3-memo', edits: [] }, 'Edited ‹Q3 memo›', 'Editing ‹Q3 memo›', 'Could not edit ‹Q3 memo›'],
    ['artifact_resolve', { artifact: 'q3-memo', threadId: 'th-1', reopen: true }, 'Reopened a comment on ‹Q3 memo›', 'Resolving a comment on ‹Q3 memo›', 'Could not resolve a comment on ‹Q3 memo›'],
  ];

  it.each(forms)('%s %j: done, running and failed', (tool, input, done, running, failed) => {
    const label = (outcome: 'done' | 'running' | 'failed') => {
      const b = builder();
      b.turn('u1');
      readMemo(b);
      b.toolUse('t1', MAWS(tool), input);
      if (outcome === 'done') b.result('t1', json({ status: 'ok' }));
      if (outcome === 'failed') b.result('t1', `${tool}: the host refused it`, { isError: true });
      return cellOf(b, 't1').label;
    };
    expect([label('done'), label('running'), label('failed')]).toEqual([done, running, failed]);
  });
});

describe('where an artifact’s title comes from', () => {
  const edit = (b: Builder, id: string, artifact: string) => {
    b.toolUse(id, MAWS('artifact_edit'), { artifact, edits: [] });
    b.result(id, json({ status: 'ok' }));
  };

  it('this turn’s results come before an earlier turn’s', () => {
    const b = builder();
    b.turn('u1');
    readMemo(b);
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('r1', MAWS('artifact_read'), { artifact: 'q3-memo' });
    b.result('r1', json({ status: 'read', artifactId: MEMO_ID, kind: 'document', title: 'Q3 memo, revised', revision: 5, handle: 'q3-memo', versions: [] }));
    edit(b, 't1', 'q3-memo');
    b.end(['u2']);
    expect(cellOf(b, 't1').label).toBe('Edited ‹Q3 memo, revised›');
  });

  it('a creation, a list, a search and a screenshot name what they named; a failed result names nothing', () => {
    const named = (giving: (b: Builder) => void) => {
      const b = builder();
      b.turn('u1');
      giving(b);
      edit(b, 't1', 'q3-memo');
      return cellOf(b, 't1').label;
    };
    expect(named((b) => {
      b.toolUse('c1', MAWS('artifact_create'), { kind: 'document', title: 'Q3 memo', handle: 'q3-memo' });
      b.result('c1', json({ status: 'created', artifactId: MEMO_ID, kind: 'document', title: 'Q3 memo', revision: 0, handle: 'q3-memo' }));
    })).toBe('Edited ‹Q3 memo›');
    expect(named((b) => {
      b.toolUse('l1', MAWS('artifact_list'), {});
      b.result('l1', json({ status: 'listed', artifacts: [{ id: MEMO_ID, handle: 'q3-memo', kind: 'document', title: 'Q3 memo', revision: 4, updatedAt: '2026-09-28T09:00:00.000Z' }] }));
    })).toBe('Edited ‹Q3 memo›');
    expect(named((b) => {
      b.toolUse('s1', MAWS('artifact_search'), { query: 'quarter' });
      b.result('s1', json({ status: 'found', hits: [{ id: MEMO_ID, handle: 'q3-memo', kind: 'document', title: 'Q3 memo', revision: 4, updatedAt: '2026-09-28T09:00:00.000Z' }], more: false }));
    })).toBe('Edited ‹Q3 memo›');
    expect(named((b) => {
      b.toolUse('p1', MAWS('artifact_screenshot'), { id: 'q3-memo' });
      b.result('p1', [IMAGE, ...json({ status: 'captured', id: 'q3-memo', deliverableId: MEMO_ID, title: 'Q3 memo', width: 64, height: 64, bytes: 9, consoleErrors: [] })]);
    })).toBe('Edited ‹Q3 memo›');
    expect(named((b) => {
      b.toolUse('r1', MAWS('artifact_read'), { artifact: 'q3-memo' });
      b.result('r1', 'artifact_read: no artifact "q3-memo" in this session', { isError: true });
    })).toBe('Edited ‹q3-memo›');
  });
});

describe('twelve edits of one document (acceptance 10)', () => {
  const twelve = () => {
    const b = builder();
    b.turn('u1');
    readMemo(b);
    b.end(['u1']);
    b.turn('u2');
    for (let n = 1; n <= 12; n += 1) {
      b.toolUse(`e${n}`, MAWS('artifact_edit'), { artifact: 'q3-memo', edits: [] });
      if (n === 4 || n === 9) b.result(`e${n}`, `artifact_edit: no block "b${n}" in the document\n{"reason":"invalid"}`, { isError: true });
      else b.result(`e${n}`, json({ status: 'edited', revision: 4 + n }));
    }
    b.end(['u2']);
    return b;
  };

  it('are one run said once, and the two that failed are marked, not on its line, since the same edit went through after them', () => {
    const [run] = groupsOf(twelve());
    expect(run.cells).toHaveLength(12);
    expect(run.summary).toBe('Edited ‹Q3 memo› · 12 steps');
    expect(run.cells.flatMap((cell, i) => (cell.repaired === true ? [i] : []))).toEqual([3, 8]);
    expect(dividersOf(twelve()).at(-1)).toMatchObject({ parts: ['edited ‹Q3 memo› 12 times (2 failed)'], outcome: { failed: [] } });
  });

  it('opened, each row names the document by its title, and a failed row carries the first line of its error', () => {
    const [run] = groupsOf(twelve());
    expect(run.cells.map((cell) => cell.label)).toEqual(Array.from({ length: 12 }, (_, i) => (i === 3 || i === 8 ? 'Could not edit ‹Q3 memo›' : 'Edited ‹Q3 memo›')));
    expect(run.cells.map((cell) => cell.error ?? null)).toEqual(Array.from({ length: 12 }, (_, i) => (i === 3 ? 'no block "b4" in the document' : i === 8 ? 'no block "b9" in the document' : null)));
    expect(run.cells[3].doneLabel).toBe('Edited ‹Q3 memo›');
    expect(run.cells[0].doneLabel).toBeUndefined();
  });
});

describe('a failed call carries the line of its error that says why', () => {
  const failed = (name: string, input: Record<string, unknown>, content: string) => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', name, input);
    b.result('t1', content, { isError: true, ...(name === 'Bash' && { structured: BASH_RESULT('') }) });
    b.end(['u1']);
    return cellOf(b, 't1');
  };

  it.each([
    ['a shell call, never its exit code where a line says why', 'Bash', { command: 'make build' }, 'Exit code 2\nmake: Cannot find a rule for the target', 'make: Cannot find a rule for the target'],
    ['a shell call whose lines give no reason', 'Bash', { command: 'make build' }, 'Exit code 2\nrow 1 of 40\nrow 2 of 40', 'ended with code 2'],
    ['a read, the engine’s refusal tags stripped', 'Read', { file_path: 'src/missing.ts' }, '<tool_use_error>File does not exist.</tool_use_error>', 'File does not exist'],
    ['an MCP call, blank lines skipped', 'mcp__docs__search', { query: 'tokens' }, '\n\n  rate limited  \ntry again later', 'rate limited'],
    ['a shell call the engine aborted, its tags stripped', 'Bash', { command: 'sleep 60' }, '<error>Command was aborted before completion</error>', 'Command was aborted before completion'],
    ['an artifact call, the host’s own tool name stripped', MAWS('artifact_export'), { artifact: 'q3-memo', format: 'pdf' }, 'artifact_export: the exporter is not available', 'the exporter is not available'],
  ])('%s', (_name, tool, input, content, error) => {
    const cell = failed(tool, input, content);
    expect([cell.status, cell.error]).toEqual(['error', error]);
  });
});

describe('a stopped call names its short command or its artifact (decision 23, R2, from M3)', () => {
  const stopped = (calls: (b: Builder) => void, id: string) => {
    const b = builder();
    b.turn('u1');
    calls(b);
    b.end(['u1'], { isError: true, result: 'error_during_execution', terminalReason: 'aborted_tools' });
    const cell = cellOf(b, id);
    expect(cell.status).toBe('stopped');
    return cell;
  };

  it('a shell call with no description: `Stopped: ` and the short form, or `Stopped a command` where the rule refuses the line', () => {
    expect(stopped((b) => b.toolUse('t1', 'Bash', { command: 'cd /repo && git log main feature extra' }), 't1').label).toBe('Stopped: `git log main feature…`');
    expect(stopped((b) => b.toolUse('t1', 'Bash', { command: './deploy.sh production' }), 't1').label).toBe('Stopped a command');
    expect(stopped((b) => b.toolUse('t1', 'Bash', { command: './deploy.sh production', description: 'Deploy the site' }), 't1').label).toBe('Stopped: Deploy the site');
  });
});
