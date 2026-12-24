// UX wave U2 (O-29, O-15; the U2a document, M2, Interfaces §B, decisions 7 and 8, acceptance 7): the parts of what a turn
// did (its details), in Claude Desktop's words and by its counting, through the reducer and the derivation as every route
// draws them. What a run's one line reads is run-line.test.ts's. Invented content.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { captionParts, stepsOfCells, turnOrder, type CaptionPart, type CaptionStep } from './caption';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { BASH_RESULT, builder, task, tool, type Builder } from './test-events';
import { webFetchCases } from '../../../../../test/support/web-fetch-recorded';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;
const drawn = (events: SessionEvent[]): Row[] => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));
const runOf = (b: Builder): RowOf<'group'> => drawn(b.events).find((row): row is RowOf<'group'> => row.kind === 'group')!;
const words = (parts: readonly CaptionPart[]) => parts.map((part) => part.text).join(', ');
/** The parts of one run's calls, in the order each kind first occurred. */
const did = (b: Builder) => words(captionParts(stepsOfCells(runOf(b).cells)));
const lineOf = (b: Builder): RowOf<'divider'> => drawn(b.events).find((row): row is RowOf<'divider'> => row.kind === 'divider')!;

// The calls of a turn, each as one builder step: a read, an edit (one line in), a command, a search
const read = (b: Builder, id: string, path: string) => {
  b.toolUse(id, 'Read', { file_path: path });
  b.result(id, 'contents');
};
const edit = (b: Builder, id: string, path: string, outcome: 'done' | 'error' = 'done') => {
  b.toolUse(id, 'Edit', { file_path: path, old_string: 'one', new_string: 'one\ntwo' });
  b.result(id, outcome === 'done' ? 'edited' : 'String not found in file.', { isError: outcome === 'error' });
};
const run = (b: Builder, id: string, command: string, outcome: 'done' | 'error' = 'done') => {
  b.toolUse(id, 'Bash', { command });
  b.result(id, outcome === 'done' ? 'ok' : 'Exit code 1', { isError: outcome === 'error', structured: BASH_RESULT('ok') });
};
const grep = (b: Builder, id: string, pattern: string) => {
  b.toolUse(id, 'Grep', { pattern });
  b.result(id, 'src/a.ts:1: match');
};
const fetch = (b: Builder, id: string, url: string) => {
  b.toolUse(id, 'WebFetch', { url, prompt: 'summarise' });
  b.result(id, 'a page');
};
const turnOf = (calls: (b: Builder) => void) => {
  const b = builder();
  b.turn('u1');
  calls(b);
  b.end(['u1']);
  return b;
};

describe('the parts of a run’s calls', () => {
  it('two reads of different files, one edit, three commands of which one failed and one search, with the edit’s lines on the row', () => {
    const b = turnOf((t) => {
      read(t, 't1', '/w/a.ts');
      read(t, 't2', '/w/b.ts');
      edit(t, 't3', '/w/c.ts');
      run(t, 't4', 'pnpm lint');
      run(t, 't5', 'pnpm test', 'error');
      run(t, 't6', 'pnpm build');
      grep(t, 't7', 'TODO');
    });
    const group = runOf(b);
    expect(did(b)).toBe('read 2 files, edited a file, ran 3 commands (1 failed), searched code');
    expect(group.counts).toEqual({ added: 2, removed: 1 });
  });

  // UX wave U3b, M5 (acceptance 12): the web plugin's fetch is a page fetched, as WebFetch's is, in the run's caption
  // and in the turn's line
  it('the web plugin’s fetch is a `web_fetch` step, as WebFetch: "fetched a page"', () => {
    for (const [label, call] of webFetchCases()) {
      const b = turnOf((t) => {
        read(t, 't1', '/w/a.ts');
        read(t, 't2', '/w/b.ts');
        t.toolUse('t3', call.toolName, call.input);
        t.result('t3', call.result);
      });
      expect(stepsOfCells(runOf(b).cells).map((step) => step.kind), label).toEqual(['read', 'read', 'web_fetch']);
      expect(lineOf(b).parts, label).toEqual(['read 2 files', 'fetched a page']);
    }
  });

  it('a part of files counts paths and a part of commands counts calls', () => {
    const b = turnOf((t) => {
      read(t, 't1', '/w/a.ts');
      read(t, 't2', '/w/b.ts');
      read(t, 't3', '/w/a.ts');
      run(t, 't4', 'pnpm test');
      run(t, 't5', 'pnpm test');
    });
    expect(did(b)).toBe('read 2 files, ran 2 commands');
  });

  it('a file whose edit failed and then succeeded has no mark; two failed edits of one file are one failed key', () => {
    const recovered = turnOf((t) => {
      read(t, 't0', '/w/notes.md');
      edit(t, 't1', '/w/a.ts', 'error');
      edit(t, 't2', '/w/a.ts');
    });
    expect(did(recovered)).toBe('read a file, edited a file');
    const failed = turnOf((t) => {
      read(t, 't0', '/w/notes.md');
      edit(t, 't1', '/w/a.ts', 'error');
      edit(t, 't2', '/w/a.ts', 'error');
    });
    expect(did(failed)).toBe('read a file, edited a file (1 failed)');
    // the same on one path alone, where the parts name the file
    const alone = turnOf((t) => {
      edit(t, 't1', '/w/a.ts', 'error');
      edit(t, 't2', '/w/a.ts', 'error');
    });
    expect(did(alone)).toBe('edited a.ts (1 failed)');
    const back = turnOf((t) => {
      edit(t, 't1', '/w/a.ts', 'error');
      edit(t, 't2', '/w/a.ts');
    });
    expect(did(back)).toBe('edited a.ts');
  });

  it('a call of no kind reads its row’s words: two ToolSearch calls with different counts are two parts, the same words twice are counted', () => {
    const search = (t: Builder, id: string, n: number) => {
      t.toolUse(id, 'ToolSearch', { query: 'select:x' });
      t.result(id, 'loaded', { structured: { matches: Array.from({ length: n }, (_, i) => `tool${i}`) } });
    };
    const two = turnOf((t) => {
      search(t, 't1', 2);
      search(t, 't2', 3);
    });
    expect(did(two)).toBe('loaded 2 tools, loaded 3 tools');
    const twice = turnOf((t) => {
      search(t, 't1', 2);
      search(t, 't2', 2);
      t.toolUse('t3', 'mcp__docs__search', { q: 'x' });
      t.result('t3', 'boom', { isError: true });
    });
    expect(did(twice)).toBe('loaded 2 tools 2 times, searched in docs (1 failed)');
    const skill = turnOf((t) => {
      t.toolUse('t1', 'Skill', { skill: 'release-notes' });
      t.result('t1', 'loaded');
      run(t, 't2', 'pnpm test');
    });
    expect(did(skill)).toBe('ran a command, read the skill release-notes');
  });

  it('a stopped call of no kind is counted under its done words', () => {
    const b = turnOf((t) => {
      t.toolUse('t1', 'mcp__docs__search', { q: 'x' });
      t.result('t1', 'ok');
      t.toolUse('t2', 'mcp__docs__search', { q: 'y' }); // no result when the turn closes
    });
    const group = runOf(b);
    expect(group.cells.map((cell) => [cell.label, cell.doneLabel])).toEqual([['Used docs · search', undefined], ['Stopped: `docs · search`', 'Used docs · search']]);
    expect(did(b)).toBe('searched in docs 2 times (1 stopped)');
  });
});

describe('the parts, by hand', () => {
  const step = (partial: Partial<CaptionStep>): CaptionStep => ({ kind: 'command', key: 'k', words: '', outcome: 'succeeded', path: null, ...partial });

  it('a step still running clears its key’s outcome until it ends; a stopped one does not replace an outcome the key has', () => {
    expect(words(captionParts([step({ key: 'a', outcome: 'failed' }), step({ key: 'a', outcome: 'running' })]))).toBe('ran a command');
    expect(words(captionParts([step({ key: 'a', outcome: 'failed' }), step({ key: 'a', outcome: 'stopped' })]))).toBe('ran a command (1 failed)');
    expect(words(captionParts([step({ key: 'a', outcome: 'stopped' })]))).toBe('ran a command (1 stopped)');
  });

  it('a part counts its keys: a file read twice is one, a list written twice one, and a run of no step has no part', () => {
    expect(captionParts([
      step({ kind: 'todos', key: 'd1' }), step({ kind: 'todos', key: 'd2' }), step({ kind: 'read', key: '/a', path: '/a' }), step({ kind: 'read', key: '/a', path: '/a' }), step({ kind: 'read', key: '/b', path: '/b' }),
    ]).map(({ text, calls, count }) => [text, calls, count])).toEqual([['updated todos', 2, 2], ['read 2 files', 3, 2]]);
    expect(captionParts([])).toEqual([]);
  });

});

describe('a turn’s line (acceptance 7, decisions 8 and 9)', () => {
  it('a closed turn’s line carries every part, ordered by what changed, and the lines of its finished edits', () => {
    const b = turnOf((t) => {
      run(t, 't1', 'pnpm test');
      read(t, 't2', '/w/src/copy.ts');
      edit(t, 't3', '/w/src/copy.ts');
      t.text('m1', 0, 'Now the docs.');
      run(t, 't4', 'pnpm lint');
      run(t, 't5', 'pnpm build');
      grep(t, 't6', 'TODO');
      fetch(t, 't7', 'https://example.test');
      edit(t, 't8', '/w/README.md', 'error');
    });
    const line = lineOf(b);
    expect(line.parts).toEqual(['edited 2 files (1 failed)', 'ran 3 commands', 'read a file', 'searched code', 'fetched a page']);
    expect(line.counts).toEqual({ added: 2, removed: 1 });
    expect(line.toolCalls).toBe(8); // the data the report reads until U2b
  });

  // The branch review's second finding: a Read that returned image blocks is an image row of its own (cells.ts), and its
  // step is keyed by its file's path like any other read: one key, so the one file's part (`read home.png`)
  const image = (b: Builder, id: string, path: string) => {
    b.toolUse(id, 'Read', { file_path: path });
    b.result(id, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }], { structured: { isImage: true } });
  };

  it('two reads of one image are one file', () => {
    const b = turnOf((t) => {
      image(t, 't1', '/w/shots/home.png');
      image(t, 't2', '/w/shots/home.png');
    });
    expect(drawn(b.events).flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [])).filter((cell) => cell.detail.kind === 'image')).toHaveLength(2);
    expect(lineOf(b).parts.join(', ')).toBe('read home.png');
  });

  it('the turn order moves a merged part that names a changed file to the front', () => {
    const b = turnOf((t) => {
      run(t, 't1', 'pnpm test');
      read(t, 't2', '/w/src/copy.ts');
      edit(t, 't3', '/w/src/copy.ts');
    });
    expect(did(b)).toBe('ran a command, read and edited copy.ts');
    expect(lineOf(b).parts.join(', ')).toBe('read and edited copy.ts, ran a command');
  });

  it('counts an agent of a subagent row, a message to a subagent and a message to another session by recipient', () => {
    const b = turnOf((t) => {
      t.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' });
      t.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: false, spawnDepth: 1, prompt: null });
      t.emit('subagent.finished', { taskId: task('k1'), status: 'completed', summary: null, outputFile: null, reason: null });
      t.result('a1', 'done');
      t.toolUse('m1', 'SendMessage', { to: 'k1', message: 'one more thing' });
      t.result('m1', 'sent');
      t.toolUse('m2', 'SendMessage', { to: 'peer-a', message: 'hello' });
      t.result('m2', JSON.stringify({ success: true }));
      t.toolUse('m3', 'SendMessage', { to: 'peer-a', message: 'again' });
      t.result('m3', JSON.stringify({ success: true }));
      t.toolUse('m4', 'SendMessage', { to: 'peer-b', message: 'hi' });
      t.result('m4', JSON.stringify({ success: true }));
    });
    expect(lineOf(b).parts.join(', ')).toBe('ran an agent, messaged a subagent, messaged 2 other sessions');
  });

  // The architect's ruling on M5 (G), narrowed: every agent of the turn's subagent rows is a step, but one whose start
  // names a call of this turn that launches nothing. Live, an agent the turn messaged starts again under the sending
  // call's id (u3-tasks-r1's turn be122771); the message is the step, as the file and another machine's rows read it
  describe('an agent a message of this turn re-started is no step of it', () => {
    const lines = (b: Builder) => drawn(b.events).filter((row): row is RowOf<'divider'> => row.kind === 'divider').map((row) => row.parts.join(', '));
    const launch = (t: Builder, call: string, agent: string) => {
      t.toolUse(call, 'Agent', { description: 'Survey', prompt: 'p' });
      t.emit('subagent.started', { taskId: task(agent), toolUseId: tool(call), description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      t.result(call, 'Async agent launched.');
    };

    it('a start carrying the turn’s own SendMessage call reads the message only, and the launching turn its agent', () => {
      const b = builder();
      b.turn('u1');
      launch(b, 'a1', 'k1');
      b.end(['u1']);
      b.turn('u2');
      b.toolUse('m1', 'SendMessage', { to: 'k1', message: 'one more thing' });
      b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('m1'), description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.result('m1', 'sent');
      b.end(['u2']);
      expect(lines(b)).toEqual(['ran an agent', 'messaged a subagent']);
    });

    it('a nested launch, its start naming a call this turn does not hold, counts with the agent that made it', () => {
      const b = turnOf((t) => {
        launch(t, 'a1', 'k1');
        t.emit('subagent.started', { taskId: task('k2'), toolUseId: tool('a-inner'), description: 'Inner', subagentType: null, isBackground: true, spawnDepth: 2, prompt: null });
      });
      expect(lines(b)).toEqual(['ran 2 agents']);
    });
  });

  // The M2 review: a sent message's step reads its call's own result, as a call's does: a failed send is marked failed,
  // one with no result in a closed turn stopped, a refusal that stands alone is no step, a stopped refusal a stopped one
  describe('a sent message’s step, by its call’s own result', () => {
    type Outcome = 'failed' | 'unfinished' | 'refused' | 'rejected';
    const agent = (t: Builder) => {
      t.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' });
      t.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: false, spawnDepth: 1, prompt: null });
      t.emit('subagent.finished', { taskId: task('k1'), status: 'completed', summary: null, outputFile: null, reason: null });
      t.result('a1', 'done');
    };
    const send = (outcome: Outcome) => {
      const b = builder();
      b.turn('u1');
      agent(b);
      b.toolUse('m1', 'SendMessage', { to: 'k1', message: 'one more thing' });
      if (outcome === 'failed') b.result('m1', 'No agent is listening.', { isError: true });
      if (outcome === 'refused') b.result('m1', 'Permission to use SendMessage has been denied.', { isError: true, denial: 'permission-rule' });
      if (outcome === 'rejected') b.result('m1', 'The user doesn’t want to proceed with this tool use.', { isError: true, denial: 'user-rejected' });
      b.end(['u1'], outcome === 'rejected' ? { isError: true, result: 'error_during_execution', terminalReason: 'aborted_tools' } : {});
      return lineOf(b);
    };

    it.each([
      ['failed', 'ran an agent, messaged a subagent (1 failed)'],
      ['unfinished', 'ran an agent, messaged a subagent (1 stopped)'],
      ['refused', 'ran an agent'],
      ['rejected', 'ran an agent, messaged a subagent (1 stopped)'],
    ] as const)('to a subagent, %s', (outcome, did) => {
      expect(send(outcome).parts.join(', ')).toBe(did);
    });
  });
});
