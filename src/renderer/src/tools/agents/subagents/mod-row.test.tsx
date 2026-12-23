// @vitest-environment happy-dom
// Mod client repair, U4: an agent's row as a mod changes it (mod-row.ts), in the Subagents card and the panel's row: the
// label, a drawing read as one line, the row hidden and shown again, and the ask an agent that works is sent again.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderAnswer } from '@shared/engine/surface';
import type { AppSessionId, TaskId } from '@shared/graph/ids';
import { status } from '../../../../../../test/support/builders';
import { at } from '../../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../../engine-surface/registry';
import { parseTree } from '../../../engine-surface/tree';
import { useSessions } from '../../../stores/sessions';
import { installFakeMain, ok } from '../../../test-support/code';
import { cardAgentRows } from '../../../panel/summary/Subagents';
import { applyTaskEvents, emptyGraph } from '../model/task-graph';
import { event } from '../../../../../../test/support/agents-events';
import { panelRows } from './panel-rows';
import { modAgentRow, useHiddenAgents, useModAgentRow } from './mod-row';

const answer = (tree: unknown, props: Record<string, unknown> = {}, rewritten = false): RenderAnswer => ({ tree, props, rewritten, hooked: true });
const read = (...of: Parameters<typeof answer>) => modAgentRow({ ...answer(...of), tree: parseTree(of[0]) });
const ENGINE = { type: 'engine', ref: 1 };

describe('what a mod changes of an agent’s row', () => {
  it('is its label where the hook rewrote it, its drawing as one line of text, and whether it is in the list', () => {
    expect(modAgentRow(null)).toEqual({ hidden: false, title: null, words: null });
    expect(read(ENGINE, { status: 'running', label: 'Reads the notes' }, true)).toEqual({ hidden: false, title: 'Reads the notes', words: null });
    expect(read(ENGINE, { isHidden: true }, true).hidden).toBe(true);
    const drawn = { type: 'Box', props: {}, children: [
      { type: 'Text', props: { bold: true }, children: ['docs\n', 'agent'] },
      { type: 'Button', props: { key: 'stop', label: 'Stop' }, press: { plugin: 'p', handle: 1 } },
      { type: 'Link', props: { href: 'https://example.com/' }, children: ['notes'] },
    ] };
    expect(read(drawn).words).toBe('docs agent notes');
  });
});

describe('a hidden row', () => {
  it('leaves its children in its own place, open or not, and none of the card’s four places taken', () => {
    const id = (name: string) => name as TaskId;
    const agent = (taskId: string, parent: string | null = null) => [
      ...(parent === null ? [] : [event('tool.use', { toolUseId: `toolu_${taskId}`, toolName: 'Agent', agentId: parent })]),
      event('subagent.started', { taskId, toolUseId: `toolu_${taskId}` }),
    ];
    const graph = applyTaskEvents(emptyGraph(), [...agent('A'), ...agent('A1', 'A'), ...['B', 'C', 'D', 'E'].flatMap((name) => agent(name))]);
    const shown = (rows: readonly { taskId?: TaskId; depth: number }[]) => rows.map((row) => `${row.taskId} ${row.depth}`);
    const card = cardAgentRows(graph, new Set(), new Set([id('A')]));
    expect(shown(card.rows)).toEqual(['A 0', 'A1 0', 'B 0', 'C 0', 'D 0', 'E 0']);
    expect(card.more).toBe(0);
    expect(shown(panelRows(graph, new Set([id('A')]), new Set()).running as never).slice(0, 2)).toEqual(['A 0', 'A1 1']);
    expect(shown(panelRows(graph, new Set(), new Set(), new Set([id('A')])).running as never).slice(0, 2)).toEqual(['A 0', 'A1 0']);
  });
});

describe('the row’s ask', () => {
  let key: AppSessionId;
  let n = 0;
  let hidden: boolean;
  let main: ReturnType<typeof installFakeMain>;
  const AGENT = 'agent-1' as TaskId;
  const asks = () => main.calls.filter((call) => call.name === 'session.ui.renderSite').map((call) => call.input);
  function Row({ status: at }: { status: string }) {
    const row = useModAgentRow(key, AGENT, at);
    const gone = useHiddenAgents(key, [AGENT]);
    return <p>{`${row.title ?? 'own'} ${row.hidden} ${gone.size}`}</p>;
  }
  beforeEach(() => {
    vi.useFakeTimers();
    resetSurfaceRegistry();
    key = at(`App-agent-row-${++n}` as AppSessionId);
    hidden = false;
    main = installFakeMain((name) => ok(name === 'session.ui.renderSite' ? answer(ENGINE, { label: 'Reads', isHidden: hidden }, true) : {}));
    useSessions.setState({ engine: new Map([[key, { ...status(key), uiSurface: { clientId: 'maws-main' } }]]) });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useSessions.setState({ engine: new Map() });
    resetSurfaceRegistry();
    delete (window as { maws?: unknown }).maws;
  });

  it('names the agent and nothing else, and goes out again every five seconds while the agent works, and once when it ends', async () => {
    const view = render(<Row status="running" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(asks()).toMatchObject([{ component: 'AgentRow', instanceId: AGENT, props: {} }]);
    expect(screen.getByText('Reads false 0')).toBeTruthy();
    hidden = true;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(asks()).toHaveLength(2);
    expect(screen.getByText('Reads true 1')).toBeTruthy();
    hidden = false;
    view.rerender(<Row status="done" />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(asks()).toHaveLength(3);
    expect(screen.getByText('Reads false 0')).toBeTruthy();
  });

  it('goes out again for an agent that ends before its first answer is in', async () => {
    const view = render(<Row status="running" />);
    view.rerender(<Row status="done" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(asks()).toHaveLength(2);
  });
});
