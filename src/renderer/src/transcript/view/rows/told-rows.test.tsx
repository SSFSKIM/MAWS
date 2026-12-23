// Tool rows (docs/doperpowers/specs/2026-12-23-tool-rows-design.md, bindings 3 to 8 and the acceptance's last two points):
// the rows that show what a call left or found: a list of sessions, pictures side by side, a pull request, and a run
// whose red reason leads to its call; and that a closed row holds nothing of its calls' results. A message, the agents a
// row started and the turn's line are in peer.test.tsx, work.test.tsx and Divider.test.tsx. Every word is invented.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { useLanded } from '../../../known/landed';
import { useTranscriptStore } from '../../../stores/transcript';
import type { Row } from '../../model/rows';
import { BASH_RESULT, builder, task, tool, uuid, type Builder } from '../../model/test-events';
import { renderRow, storeWith } from './test-support';

afterEach(() => {
  cleanup();
  useLanded.setState({ pulls: new Map(), tasks: new Map() });
});

type CellRow = Extract<Row, { kind: 'cell' }>;
type GroupRow = Extract<Row, { kind: 'group' }>;

// One finished turn of `build`, its work in view and every row in it closed
async function finished(build: (b: Builder) => void) {
  const b = builder();
  b.turn('u1');
  build(b);
  b.end(['u1']);
  const store = await storeWith(b.events as SessionEvent[]);
  act(() => useTranscriptStore.getState().toggleTurn(store.key, useTranscriptStore.getState().entries[store.key]!.state.order[0]!));
  const cells = () => store.rows().filter((row): row is CellRow => row.kind === 'cell');
  const group = () => store.rows().find((row): row is GroupRow => row.kind === 'group')!;
  return { store, cells, group };
}
const label = (root: ParentNode) => root.querySelector('.transcript-cell-label')?.textContent;
const facts = (root: ParentNode) => [...root.querySelectorAll('.transcript-fact')].map((fact) => fact.textContent);

// The board's report of 2026-12: an agent whose own turn is over while work it started goes on is still at work, as the
// agents' card says, by the same fact from the session's task graph.
describe('the agents a row started', () => {
  const agent = (b: Builder, call: string, id: string, name: string) => {
    b.toolUse(call, 'Agent', { description: name, prompt: 'p' });
    b.emit('subagent.started', { taskId: task(id), toolUseId: tool(call), description: name, subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.result(call, 'Async agent launched successfully.', { structured: { isAsync: true, status: 'async_launched', agentId: id } });
  };
  const over = (b: Builder, id: string, summary: string) => b.emit('subagent.finished', { taskId: task(id), status: 'completed', summary, outputFile: null, reason: null });
  const drawn = async (build: (b: Builder) => void) => {
    const { store } = await finished(build);
    const row = () => store.rows().find((one): one is Extract<Row, { kind: 'subagent' }> => one.kind === 'subagent')!;
    const view = renderRow(row(), { storeKey: store.key });
    return { store, row, ...view, again: () => view.rerenderRow(row()) };
  };
  const says = (root: ParentNode) => [...root.querySelectorAll('.transcript-list-line')].map((line) => [line.querySelector<HTMLElement>('.transcript-agent-mark')!.dataset.status, line.querySelector('.transcript-list-says')!.textContent]);

  it('says one that waits on work of its own is still working, on what, its time going on, until it is over', async () => {
    const scene = await drawn((b) => {
      agent(b, 'a1', 'k1', 'Research dates');
      agent(b, 'a2', 'k2', 'Study the export');
      over(b, 'k1', 'Two pages are safe');
      over(b, 'k2', 'Started the full export');
    });
    expect(scene.row().status).toBe('finished');
    const { setAgents } = useTranscriptStore.getState();
    act(() => setAgents(scene.store.key, undefined, new Map([['k2', 'Waiting on background work · npm run export']])));
    scene.again();
    expect([scene.row().status, facts(scene.container)]).toEqual(['working', ['1 still working']]);
    expect(says(scene.container)).toEqual([['finished', 'Two pages are safe'], ['working', 'Waiting on background work · npm run export']]);
    act(() => setAgents(scene.store.key, undefined, undefined));
    scene.again();
    expect([scene.row().status, facts(scene.container)]).toEqual(['finished', []]);
  });

  it('says one the engine started again is at work, though its first end was told, until it ends again', async () => {
    const told = (b: Builder, id: string, detail: string) => b.emit('user.message', {
      messageUuid: uuid(`end-${id}`), content: detail, isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null,
      arrival: [{ class: 'task', taskId: id, toolUseId: 'a1', runId: null, outcome: 'completed', summary: 'Agent "Study the export" finished', durationMs: null, outputFile: null, detail }],
    } as never);
    const first = (b: Builder) => {
      agent(b, 'a1', 'k1', 'Study the export');
      over(b, 'k1', 'Started the full export');
      told(b, 'k1', 'Still running, I will wait');
    };
    const again = (b: Builder) => {
      b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Study the export', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.emit('subagent.progress', { taskId: task('k1'), description: 'Reading the exported rows', lastToolName: 'Read', summary: null, usage: { totalTokens: 1, toolUses: 6, durationMs: 1 } });
    };
    const working = await drawn((b) => { first(b); again(b); });
    expect([working.row().status, says(working.container)]).toEqual(['working', [['working', 'Reading the exported rows']]]);
    cleanup();
    const ended = await drawn((b) => { first(b); again(b); over(b, 'k1', 'Every row is there'); });
    expect(says(ended.container)).toEqual([['finished', 'Every row is there']]);
  });

  it('leaves one that failed as it is, and derives no turn again whose agents do not wait', async () => {
    const scene = await drawn((b) => {
      agent(b, 'a1', 'k1', 'Study the export');
      b.emit('subagent.finished', { taskId: task('k1'), status: 'failed', summary: null, outputFile: null, reason: null });
    });
    const before = scene.row();
    act(() => useTranscriptStore.getState().setAgents(scene.store.key, undefined, new Map([['other', 'Waiting on background work']])));
    expect(scene.row()).toBe(before);
    act(() => useTranscriptStore.getState().setAgents(scene.store.key, undefined, new Map([['k1', 'Waiting on background work']])));
    expect(scene.row().status).toBe('finished_with_errors');
  });

  it('says what a working one does in words, never by a tool’s bare name', async () => {
    const doing = async (description: string, lastToolName: string | null) => {
      const scene = await drawn((b) => {
        agent(b, 'a1', 'k1', 'Time the import');
        b.emit('subagent.progress', { taskId: task('k1'), description, lastToolName, summary: null, usage: { totalTokens: 1, toolUses: 6, durationMs: 1 } });
      });
      const [line] = says(scene.container);
      cleanup();
      return line![1];
    };
    expect(await doing('Timing 12 of 31 files', 'Bash')).toBe('Timing 12 of 31 files'); // the engine's words for it
    expect(await doing('Time the import', 'Bash')).toBe('Running a command'); // the engine had none: it repeats the agent's name
    expect(await doing('', 'Read')).toBe('Reading files');
    expect(await doing('', 'mcp__claude_ai_Linear__create_issue')).toBe('Creating an issue in Linear');
    expect(await doing('', 'Frobnicate')).toBe('');
  });
});

describe('a list of sessions', () => {
  const listed = async (text: string) => {
    const scene = await finished((b) => {
      b.toolUse('r1', 'AgentRegistry', {});
      b.result('r1', text);
    });
    const view = renderRow(scene.cells()[0]!, { storeKey: scene.store.key });
    const line = view.container.querySelector<HTMLElement>('.transcript-cell-line')!;
    return { ...view, line, open: () => { fireEvent.click(line); view.rerenderRow(scene.cells()[0]!); return view.container.querySelector<HTMLElement>('.transcript-cell-detail')!; } };
  };

  it('says how many and how they stand, and opens to a line each, with nothing of the call’s data on it', async () => {
    const { container, line, open } = await listed(`acme
  @planner [4f2a91c0]  interactive  busy  on macbook  acme@feature-x  works on: the import page (2h)  · now: reading the schema  · active 3m
  @builder [77d0e1b2]  interactive  idle  on studio   acme@main  · active 1h

you: reviewer [0a1b2c3d]`);
    expect(label(container)).toBe('Looked up 2 sessions in acme');
    expect(facts(line)).toEqual(['1 working']);
    expect(container.querySelector('.transcript-cell-detail')).toBeNull();
    const detail = open();
    const lines = within(detail).getAllByRole('listitem');
    expect(lines.map((one) => [one.querySelector('.transcript-list-name')!.textContent, one.querySelector('.transcript-list-says')!.textContent, one.querySelector('.transcript-list-fact')!.textContent, one.querySelector<HTMLElement>('.transcript-dot')!.dataset.state])).toEqual([
      ['planner', 'reading the schema', 'macbook · feature-x · 3m', 'working'],
      ['builder', '', 'studio · main · 1h', 'idle'],
    ]);
    expect(detail.textContent).toMatch(/Listed [^.]*\.$/); // nothing here knows a session, so no mark is said to be live
    expect(detail.textContent).not.toMatch(/[{}[\]"]|4f2a91c0/);
    fireEvent.click(within(lines[0]!).getByRole('button', { name: 'Message planner' }));
    expect(within(lines[0]!).getByRole('textbox')).toBeTruthy();
  });

  it('in a format it does not know, shows the text as it came', async () => {
    const { container, open } = await listed('planner is busy; builder has gone home');
    expect(label(container)).toBe('Looked up the sessions');
    const detail = open();
    expect(detail.querySelector('.transcript-output')?.textContent).toBe('planner is busy; builder has gone home');
    expect(within(detail).queryAllByRole('listitem')).toEqual([]);
  });
});

describe('a run of pictures', () => {
  it('shows the first four small under its line, and every one large once it opens', async () => {
    const { store, group } = await finished((b) => {
      ['one', 'two', 'three', 'four', 'five'].forEach((name, i) => {
        b.toolUse(name, 'Read', { file_path: `/shots/${name}.png` }, 'm1', i);
        b.result(name, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: `AAA${i}` } }], { structured: { isImage: true } });
      });
    });
    const view = renderRow(group(), { storeKey: store.key });
    const film = () => view.container.querySelector<HTMLElement>('.transcript-film')!;
    const line = view.container.querySelector<HTMLElement>('.transcript-run-line')!;
    expect(line.querySelector('.transcript-run-label')?.textContent).toBe('Looked at one.png, looked at two.png');
    expect(facts(line)).toEqual(['5 pictures']);
    expect([film().querySelectorAll('img').length, film().hasAttribute('data-large')]).toEqual([4, false]);
    fireEvent.click(line);
    view.rerenderRow(group());
    expect([film().querySelectorAll('img').length, film().hasAttribute('data-large')]).toEqual([5, true]);
  });
});

describe('a pull request', () => {
  const URL = 'https://github.com/acme/table/pull/31';
  const twice = () => finished((b) => {
    b.toolUse('open', 'Bash', { command: 'gh pr create --title "Shorter table" --body x', description: 'Open the pull request' }, 'm1');
    b.result('open', URL, { structured: BASH_RESULT(URL) });
    b.toolUse('auto', 'Bash', { command: 'gh pr merge 31 --auto --merge', description: 'Merge it when the checks pass' }, 'm2');
    b.result('auto', '✓ Pull request acme/table#31 will be automatically merged via merge when all requirements are met', { structured: BASH_RESULT('') });
  });

  it('is a line of its own whose name opens it, and the rest of the line its details', async () => {
    const { store, cells } = await twice();
    const { container, actions, rerenderRow } = renderRow(cells()[0]!, { storeKey: store.key });
    expect(label(container)).toBe('Opened pull request #31 Shorter table');
    fireEvent.click(screen.getByText('#31'));
    expect(actions.openExternal).toHaveBeenCalledExactlyOnceWith(URL, store.key);
    rerenderRow(cells()[0]!);
    expect(container.querySelector('.transcript-cell-detail')).toBeNull(); // the press on the name opened no details
    fireEvent.click(screen.getByRole('button', { name: 'Open #31' })); // the same, for whoever has no pointer
    expect(actions.openExternal).toHaveBeenCalledTimes(2);
    fireEvent.click(container.querySelector('.transcript-cell-line')!);
    rerenderRow(cells()[0]!);
    expect(container.querySelector('.transcript-cell-detail')).not.toBeNull();
    expect(actions.openExternal).toHaveBeenCalledTimes(2);
  });

  it('says how it stands now on the newest row that names it, and on an older one only while it is pointed at', async () => {
    const { store, cells } = await twice();
    const standing = (row: CellRow) => renderRow(row, { storeKey: store.key }).container.querySelector<HTMLElement>('.transcript-standing');
    expect(cells().map((row) => standing(row))).toEqual([null, null]); // nothing the app holds: nothing said
    cleanup();
    act(() => useLanded.setState({ pulls: new Map([['acme/table#31', { state: 'working' as const, words: 'checks running' }]]) }));
    const [older, newest] = cells().map((row) => standing(row)!);
    expect([newest!.querySelector('.transcript-standing-words')?.textContent, newest!.hasAttribute('data-on-pointing')]).toEqual(['checks running', false]);
    expect(older!.hasAttribute('data-on-pointing')).toBe(true);
    act(() => useLanded.setState({ pulls: new Map([['acme/table#31', { state: 'on' as const, words: 'merged' }]]) }));
    expect(newest!.isConnected && newest!.querySelector('.transcript-standing-words')?.textContent).toBe('merged');
  });
});

describe('a run with a failure that stands', () => {
  it('names it last, its reason in red, and a press on the reason goes to the call', async () => {
    const { store, group } = await finished((b) => {
      b.toolUse('b1', 'Bash', { command: 'pnpm build', description: 'Build the app' }, 'm1', 0);
      b.result('b1', 'ok', { structured: BASH_RESULT('ok') });
      b.toolUse('s1', 'Bash', { command: './sign.sh', description: 'Sign the build' }, 'm1', 1);
      b.result('s1', 'Exit code 1\nerror: the certificate has expired', { isError: true });
    });
    const jumpTo = vi.spyOn(useTranscriptStore.getState(), 'jumpTo');
    const { container } = renderRow(group(), { storeKey: store.key });
    expect([...container.querySelectorAll('.transcript-run-label')].map((part) => part.textContent)).toEqual(['Built the app, sign the build', 'the certificate has expired']);
    fireEvent.click(screen.getByText('the certificate has expired'));
    expect(jumpTo).toHaveBeenCalledWith(store.key, 'cell:s1', { turnId: group().turnId });
    jumpTo.mockRestore();
  });
});

describe('a closed row', () => {
  it('holds nothing of what its calls answered, until it opens', async () => {
    const MARK = 'only-in-the-result';
    const { store } = await finished((b) => {
      b.toolUse('c1', 'Bash', { command: 'make', description: 'Build the app' }, 'm1', 0);
      b.result('c1', `built\n${MARK}`, { structured: BASH_RESULT(`built\n${MARK}`) });
      b.toolUse('r1', 'Read', { file_path: '/p/a.ts' }, 'm1', 1);
      b.result('r1', MARK);
      b.text('m2', 0, 'Built.');
      b.toolUse('w1', 'WebSearch', { query: 'table widths' }, 'm3');
      b.result('w1', `Links: [{"title":"${MARK}","url":"https://example.com/a"}]`);
      b.text('m4', 0, 'Found.');
      b.toolUse('x1', 'mcp__docs__search', { query: 'widths' }, 'm5');
      b.result('x1', [{ type: 'text', text: MARK }]);
    });
    const work = () => store.rows().filter((row) => row.kind === 'group' || row.kind === 'cell');
    expect(work().map((row) => row.kind)).toEqual(['group', 'cell', 'cell']);
    for (const [at, row] of work().entries()) {
      const view = renderRow(row, { storeKey: store.key });
      expect(view.container.textContent).not.toContain(MARK);
      expect(view.container.querySelector('.transcript-cell-detail, [data-group-cells]')).toBeNull();
      fireEvent.click(view.container.querySelector('.transcript-run-line, .transcript-cell-line')!);
      view.rerenderRow(work()[at]!);
      expect(view.container.querySelector('.transcript-cell-detail, [data-group-cells]')).not.toBeNull();
      if (row.kind === 'cell') expect(view.container.textContent).toContain(MARK);
      cleanup();
    }
  });
});
