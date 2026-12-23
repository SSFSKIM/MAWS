// What a folded run's one line says and what came of its turn (run-line.ts; spec 2026-12-23, bindings 2, 3 and 10),
// through the reducer and the derivation. Every command, path and output is invented.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { BASH_RESULT, builder, task, tool, type Builder } from './test-events';
import { factsOf, textOf, wordsOfCall } from './told';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;
const drawn = (events: SessionEvent[]): Row[] => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));
const of = <K extends Row['kind']>(rows: Row[], kind: K) => rows.filter((row): row is RowOf<K> => row.kind === kind);
const turnOf = (calls: (b: Builder) => void): Row[] => {
  const b = builder();
  b.turn('u1');
  calls(b);
  b.end(['u1']);
  return drawn(b.events);
};
const sh = (b: Builder, id: string, command: string, description: string, output = 'ok', failed = false) => {
  b.toolUse(id, 'Bash', { command, description });
  b.result(id, output, { isError: failed, structured: BASH_RESULT(output) });
};
const read = (b: Builder, id: string, path: string) => { b.toolUse(id, 'Read', { file_path: path }); b.result(id, 'contents'); };
const edit = (b: Builder, id: string, path: string) => { b.toolUse(id, 'Edit', { file_path: path, old_string: 'a', new_string: 'b' }); b.result(id, 'edited'); };
const summary = (rows: Row[]) => of(rows, 'group').map((run) => run.summary);
const outcome = (rows: Row[]) => of(rows, 'divider')[0]!.outcome;

describe('a run’s line', () => {
  it('says two of its calls in the past, what changed something before the checks and the checks before the reading, then the tests and the steps', () => {
    expect(summary(turnOf((b) => {
      read(b, 't1', '/w/a.ts');
      sh(b, 't2', 'rg -n dates src', 'Look for the dates');
      sh(b, 't3', 'pnpm test', 'Run the tests', ' Tests  412 passed (412)');
      edit(b, 't4', '/w/rows.ts');
    }))).toEqual(['Edited rows.ts, ran the tests · 412 passed · 4 steps']);
  });

  it('takes files changed in one way as one part, a file made and then edited as made, and counts a call said again as a step', () => {
    expect(summary(turnOf((b) => { edit(b, 't1', '/w/a.ts'); edit(b, 't2', '/w/b.ts'); edit(b, 't3', '/w/c.ts'); read(b, 't4', '/w/d.ts'); }))).toEqual(['Edited 3 files, read d.ts']);
    expect(summary(turnOf((b) => {
      b.toolUse('t1', 'Write', { file_path: '/w/new.ts', content: 'a' });
      b.result('t1', 'written', { structured: { type: 'create', filePath: '/w/new.ts', content: 'a' } });
      edit(b, 't2', '/w/new.ts');
    }))).toEqual(['Created new.ts']);
    expect(summary(turnOf((b) => { for (const id of ['t1', 't2', 't3']) sh(b, id, './seed.sh', 'Seed the table'); }))).toEqual(['Seeded the table · 3 steps']);
  });
});

describe('a failure', () => {
  it('that stands is on its run’s line with its reason and in the turn’s last line, each naming its call', () => {
    const rows = turnOf((b) => {
      edit(b, 't1', '/w/rows.ts');
      sh(b, 't2', 'pnpm typecheck', 'Check the types', 'Exit code 2\nsrc/rows.ts(4,7): error TS2554: Expected 2 arguments, but got 1.', true);
    });
    const [run] = of(rows, 'group');
    expect([run!.summary, run!.failure]).toEqual(['Edited rows.ts, check the types Expected 2 arguments, but got 1', 'cell:t2']);
    expect(run!.pieces.at(-1)).toEqual({ text: 'Expected 2 arguments, but got 1', as: 'reason' });
    expect(outcome(rows).failed).toEqual([{ cell: 'cell:t2', words: 'checking the types failed', reason: 'Expected 2 arguments, but got 1' }]);
  });

  it('that a later call of the turn repaired is marked on its call alone, in whatever run that call was', () => {
    const rows = turnOf((b) => {
      sh(b, 't1', 'pnpm typecheck', 'Check the types', 'Exit code 2\nerror: no such file', true);
      read(b, 't2', '/w/rows.ts');
      b.text('m1', 0, 'A small fix.');
      edit(b, 't3', '/w/rows.ts');
      sh(b, 't4', 'pnpm typecheck', 'Check the types again');
    });
    expect(of(rows, 'group').map((run) => [run.summary, run.failure ?? null])).toEqual([['Read rows.ts · 2 steps', null], ['Edited rows.ts, checked the types again', null]]);
    expect(of(rows, 'group')[0]!.cells[0]).toMatchObject({ error: 'no such file', repaired: true });
    expect(outcome(rows).failed).toEqual([]);
  });

  const failedAfter = (...calls: [command: string, output: string, failed?: boolean, description?: string][]) =>
    outcome(turnOf((b) => calls.forEach(([command, output, failed = false, description = `Step ${command}`], i) => sh(b, `t${i}`, command, description, output, failed)))).failed.length;
  const bad = 'Exit code 1\n Tests  2 failed | 3 passed (5)';
  const types = 'Exit code 2\na.ts(1,2): error TS2322: Type "x" is not assignable.';
  it('stands until everything that may have failed was done again', () => {
    expect(failedAfter(['npx vitest run a.test.ts b.test.ts', bad, true], ['npx vitest run a.test.ts', ' Tests  3 passed (3)'])).toBe(1);
    expect(failedAfter(['npx tsc --noEmit && npx vitest run', bad, true], ['npx tsc --noEmit', ''])).toBe(1);
    expect(failedAfter(['npx tsc --noEmit && npx vitest run', bad, true], ['npx vitest run', ' Tests  5 passed (5)'])).toBe(0);
    expect(failedAfter(['npx tsc --noEmit && npx vitest run', types, true], ['npx tsc --noEmit', ''])).toBe(1);
    expect(failedAfter(['npx tsc --noEmit && npx vitest run', types, true], ['npx tsc --noEmit', ''], ['npx vitest run', ' Tests  5 passed (5)'])).toBe(0);
    expect(failedAfter(['sed -i "" s/a/b/ x.ts && npx tsc --noEmit', types, true], ['npx tsc --noEmit', ''])).toBe(0);
    expect(failedAfter(['git push', 'Exit code 1\n ! [rejected]  main -> main (fetch first)', true], ['git pull --rebase && git push', '   1a2b3c4d..5e6f7a8b  main -> main'])).toBe(0);
    expect(failedAfter(['npm test', bad, true], ['npm test | tail -1', 'done'])).toBe(1);
  });
  it('is not answered by the model’s words alone, unless the commands say nothing', () => {
    expect(failedAfter(['cd a && npm test', bad, true, 'Run the tests'], ['cd b && npm test', ' Tests  5 passed (5)', false, 'Run the tests'])).toBe(1);
  });
  it('is not answered by a background command that was stopped', () => {
    const rows = turnOf((b) => {
      sh(b, 't1', 'npm test', 'Run the tests', bad, true);
      b.toolUse('t2', 'Bash', { command: 'npm test', description: 'Run the tests', run_in_background: true });
      b.result('t2', 'Command running in background with ID: k2', { structured: { ...BASH_RESULT(''), backgroundTaskId: 'k2' } });
      b.emit('subagent.finished', { taskId: task('k2'), toolUseId: tool('t2'), status: 'stopped', summary: null, outputFile: null, reason: null });
    });
    expect(outcome(rows).failed).toHaveLength(1);
  });
  it('of two calls in the same words is two, of one command twice is one', () => {
    expect(failedAfter(['npx vitest run a.test.ts', bad, true], ['npx vitest run b.test.ts', bad, true], ['npx vitest run b.test.ts', bad, true])).toBe(2);
  });
  it('of a message or an agent is answered by a later one that got there', () => {
    const rows = turnOf((b) => {
      b.toolUse('s1', 'SendMessage', { to: 'planner', message: 'hi' });
      b.result('s1', '{"success":false}', { structured: { success: false, message: 'No agent named planner.' } });
      b.toolUse('s2', 'SendMessage', { to: 'planner', message: 'hi' });
      b.result('s2', '{"success":true}', { structured: { success: true, message: 'Sent.' } });
      for (const [call, id, status] of [['a1', 'k1', 'failed'], ['a2', 'k2', 'completed']] as const) {
        b.toolUse(call, 'Agent', { description: 'Survey the notes', prompt: 'p' });
        b.emit('subagent.started', { taskId: task(id), toolUseId: tool(call), description: 'Survey the notes', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
        b.emit('subagent.finished', { taskId: task(id), status, summary: null, outputFile: null, reason: null });
      }
    });
    expect(outcome(rows).failed).toEqual([]);
  });

  it('of an app’s own row, a message or an agent is said once, in the words of each', () => {
    const rows = turnOf((b) => {
      b.toolUse('t1', 'mcp__maws__show_pane', { pane: 'tasks' });
      b.result('t1', 'show_pane: no tasks pane here', { isError: true });
      b.toolUse('s1', 'SendMessage', { to: 'planner', message: 'hi' });
      b.result('s1', '{"success":false}', { structured: { success: false, message: 'No agent named planner.' } });
      b.toolUse('a1', 'Agent', { description: 'Survey the notes', prompt: 'p' });
      b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey the notes', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.emit('subagent.finished', { taskId: task('k1'), status: 'failed', summary: null, outputFile: null, reason: null });
    });
    expect(outcome(rows).failed.map((one) => one.words)).toEqual(['could not open pane: no tasks pane here', 'message to planner not delivered', 'Survey the notes failed']);
  });
});

describe('what a turn landed', () => {
  it('a pull request stands as a row of its own, and one opened and merged is one in the turn’s last line, with its last test run', () => {
    const url = 'https://github.com/acme/app/pull/9';
    const rows = turnOf((b) => {
      sh(b, 't1', 'pnpm test', 'Run the tests', ' Tests  1 failed | 4 passed (5)');
      sh(b, 't2', 'pnpm test', 'Run the tests', ' Tests  5 passed (5)');
      sh(b, 't3', 'gh pr create --title "Keep rows" --body-file b.md', 'Open the pull request', url);
      sh(b, 't4', 'gh pr merge 9', 'Merge it', '✓ Merged pull request acme/app#9 (Keep rows)');
    });
    expect(rows.filter((row) => row.kind === 'group' || row.kind === 'cell').map((row) => (row.kind === 'cell' ? textOf(wordsOfCall(row)) : row.summary))).toEqual([
      'Ran the tests · 5 passed · 2 steps', 'Opened pull request #9 Keep rows', 'Merged pull request #9',
    ]);
    expect(outcome(rows)).toEqual({ tests: { passed: 5, failed: 0 }, pulls: [{ name: '#9', state: 'merged', url }], failed: [] });
  });
});

describe('a call’s own words', () => {
  it('keep what the app calls its own result, and leave out a schedule only a machine reads', () => {
    const rows = turnOf((b) => {
      b.toolUse('t1', 'mcp__maws__artifact_screenshot', { id: 'memo' });
      b.result('t1', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }, { type: 'text', text: JSON.stringify({ status: 'captured', id: 'memo', deliverableId: '0b1f6c1e-2d3a-4b5c-8d6e-7f8091a2b3c4', title: 'Memo', width: 64, height: 64, bytes: 9, consoleErrors: [] }) }]);
      b.toolUse('t2', 'CronCreate', { cron: '15 4 6 10 *', prompt: 'Look at the build', recurring: false });
      b.result('t2', 'Scheduled one-shot task ab12cd34 (15 4 6 10 *). Session-only.');
    });
    expect(of(rows, 'cell').map((cell) => [textOf(wordsOfCall(cell)), factsOf(cell)])).toEqual([['Screenshot of Memo', []], ['Scheduled “Look at the build”', []]]);
  });

  it('name whose tool it was beside a lone call only, unless its name is all there is to say', () => {
    const calls = turnOf((b) => {
      b.toolUse('t1', 'mcp__notes__sort', { description: 'Sort the notes by date' });
      b.result('t1', 'ok');
      b.toolUse('t2', 'mcp__notes__v2', {});
      b.result('t2', 'ok');
    });
    expect(summary(calls)).toEqual(['Sorted the notes by date, used notes · v2']);
    expect(of(calls, 'divider')[0]!.parts).toEqual(['sorted the notes by date', 'used notes · v2']);
    expect(of(calls, 'group')[0]!.cells.map((cell) => textOf(wordsOfCall(cell)))).toEqual(['Sorted the notes by date notes · sort', 'Used notes · v2']);
  });

  it('of a message to several, leave out every address its text opens with', () => {
    const [row] = of(turnOf((b) => {
      b.toolUse('t1', 'MessageAgent', { to: ['@planner', '@builder'], message: '@planner @builder Please rebase first.' });
    }), 'agent_message');
    expect(row?.peer?.preview).toBe('Please rebase first.');
  });
});
