// Hooks in the transcript (W1, A4): a hook that got in the way is a notice outside the work area, in Claude Desktop's
// words. One that let things go on shows nothing (fixtures.test.ts, `hooks-after-answer`), and the recorded Stop and
// prompt blocks are read there too, live and from disk (`hooks-blocking-disk`).
import { describe, expect, it } from 'vitest';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { builder, uuid, type Builder } from './test-events';

type Finish = { outcome: 'success' | 'error' | 'cancelled'; exitCode: number | null; stdout?: string; stderr?: string };
const hook = (b: Builder, id: string, name: string, event: string, finish: Finish | null) => {
  b.emit('hook.started', { hookId: id, hookName: name, hookEvent: event });
  if (finish) b.emit('hook.finished', { hookId: id, hookName: name, hookEvent: event, outcome: finish.outcome, exitCode: finish.exitCode, stdout: finish.stdout ?? '', stderr: finish.stderr ?? '' });
};
const rowsFor = (b: Builder) => rowsOf(withAllExpanded(applyEvents(createState(null, null), b.events)));
const notices = (rows: Row[]) => rows.filter((row): row is Extract<Row, { kind: 'error' }> => row.kind === 'error' && row.scope === 'hook');

describe('hooks in the transcript', () => {
  it('a UserPromptSubmit hook answering decision: block blocks too, with its reason', () => {
    const b = builder();
    b.turn('u1');
    hook(b, 'h1', 'UserPromptSubmit', 'UserPromptSubmit', { outcome: 'success', exitCode: 0, stdout: '{"decision":"block","reason":"Not on main"}' });
    expect(notices(rowsFor(b))[0]).toMatchObject({ text: 'A hook blocked your prompt · Not on main', action: 'edit_prompt' });
  });

  it('other hooks that got in the way name themselves: blocked, failed (an error), cancelled', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'rm -rf x' });
    hook(b, 'h1', 'PreToolUse:Bash', 'PreToolUse', { outcome: 'error', exitCode: 2, stderr: 'Refusing rm -rf' });
    b.result('t1', 'Refusing rm -rf', { isError: true });
    hook(b, 'h2', 'PostToolUse:Bash', 'PostToolUse', { outcome: 'error', exitCode: 1, stderr: 'lint crashed' });
    hook(b, 'h3', 'MessageDisplay', 'MessageDisplay', { outcome: 'cancelled', exitCode: null });
    const rows = notices(rowsFor(b));
    expect(rows.map((row) => [row.severity, row.text])).toEqual([
      ['notice', 'Hook PreToolUse:Bash blocked this step · Refusing rm -rf'],
      ['error', 'Hook PostToolUse:Bash failed · exit 1 · lint crashed'],
      ['notice', 'Hook MessageDisplay was cancelled'],
    ]);
  });

  it('a rewritten file that removes only the feedback record drops its notice from the turn that held it, a later turn current', () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'First answer.');
    hook(b, 'fb1', 'Stop', 'Stop', { outcome: 'success', exitCode: 0, stdout: '{"decision":"block","reason":"Say REPROMPTED and stop"}' });
    b.text('m3', 0, 'REPROMPTED');
    b.end(['u1']);
    b.turn('u2');
    hook(b, 'h2', 'UserPromptSubmit', 'UserPromptSubmit', { outcome: 'error', exitCode: 2, stderr: 'BLOCKED' });
    b.text('m5', 0, 'Second.');
    b.emit('boundary.retraction', { retractedMessageUuids: [uuid('fb1')], reason: 'transcript_rewritten', fallbackModel: null });
    const state = applyEvents(createState(null, null), b.events);
    const rows = rowsOf(withAllExpanded(state));
    expect(notices(rows).map((row) => row.id)).toEqual(['hook:h2']); // another hook's notice stays
    const retraction = rows.find((row) => row.kind === 'boundary' && row.boundaryKind === 'retraction');
    expect(retraction?.turnId).toBe(state.order[0]); // the boundary sits in the turn the record left
  });
});
