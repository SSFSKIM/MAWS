import type { SessionEvent } from '@shared/graph/events';
import { afterEach, describe, expect, it } from 'vitest';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import { serializeRows } from './serialize';
import { BASH_RESULT, builder } from './test-events';
import { configureTime } from './time';

const rows = (events: SessionEvent[]) => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));

afterEach(() => configureTime(null));

describe('serializeRows', () => {
  it('renders a turn as markdown: the prompt, the work as a list, the answer verbatim and the turn’s line, without a receipt', () => {
    configureTime({ now: '2026-09-28T15:00:00.000Z', timeZone: 'UTC' });
    const b = builder();
    b.turn('u1', 'Fix the tests');
    b.thinking('m1', 0, 'Look first.');
    b.toolUse('t1', 'Read', { file_path: '/p/a.ts' }, 'm1', 1);
    b.result('t1', '1\tx');
    b.toolUse('t2', 'Bash', { command: 'pnpm test' }, 'm1', 2);
    b.result('t2', '1 passed', { structured: BASH_RESULT('1 passed') });
    b.toolUse('t3', 'Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' }, 'm1', 3);
    b.result('t3', 'ok', { structured: { filePath: '/p/a.ts', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+y'] }] } });
    b.toolUse('t4', 'Bash', { command: 'rm -rf x' }, 'm1', 4);
    b.result('t4', 'Denied by rule', { isError: true, denial: 'permission-rule' });
    b.text('m2', 0, 'Done: **one** edit.\n\n```ts\nconst y = 1;\n```');
    b.end(['u1'], { durationMs: 134_000 });
    const markdown = serializeRows(rows(b.events));
    expect(markdown).toBe([
      '### Today 10:00 AM',
      '**You**',
      'Fix the tests',
      ['- Read and edited a.ts, ran a command', '  - Thought', '    > Look first.', '  - Read a.ts', '  - Ran `pnpm test` in 0s', '    ```', '    $ pnpm test', '    1 passed', '    ```', '  - Edited /p/a.ts +1 −1'].join('\n'),
      '- Denied: `rm -rf x` · Denied by rule',
      'Done: **one** edit.\n\n```ts\nconst y = 1;\n```',
      '*2m 14s · Read and edited a.ts, ran a command +1 −1 · 1 denied*', // UX wave U2: the turn's line (O-15), last since board ticket 789
    ].join('\n\n'));
  });

  // P4-R7: a message tool's message copies as the span it stands in for, so a pasted turn reads as the model meant it
  it('renders a message tool’s message as a `<message>` span with its Markdown verbatim, at the call’s place', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('c1', 'mcp__maws__message', { text: 'Stage 1 is done.\n\n- **37** labels missing' }, 'm1', 0);
    b.result('c1', [{ type: 'text', text: 'sent' }]);
    b.toolUse('t1', 'Bash', { command: 'sh stage.sh 2' }, 'm1', 1);
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('m2', 0, '<message>Both stages ran.</message>');
    b.end(['u1']);
    const markdown = serializeRows(rows(b.events).filter((row) => row.kind === 'to_human' || row.kind === 'cell' || row.kind === 'assistant_text'));
    expect(markdown).toBe(['<message>Stage 1 is done.\n\n- **37** labels missing</message>', '- Ran `sh stage.sh 2` in 0s\n  ```\n  $ sh stage.sh 2\n  ok\n  ```', '<message>Both stages ran.</message>'].join('\n\n'));
  });
});
