// An agent's row as the session's mods would have it (the `AgentRow` site; mod client repair, U4), wherever MAWS lists the
// session's agents: the Subagents panel and the card for running ones. The engine holds the agent and hands the hook its
// props, so the ask carries its id alone. As in Claude Desktop, what a mod changes is the row's words, on one line and
// with nothing in them to press: the label, or a drawing read as text. Its place, its press, what waits for the person
// and its elapsed time stay MAWS's. A hidden row stays mounted and asked, drawing nothing, so a hook can show it again.
import { useEffect, useMemo, useRef } from 'react';
import type { AgentId, AppSessionId, TaskId } from '@shared/graph/ids';
import { useShown } from '../../../app/shown';
import { invalidateSession, siteKey, useSurfaceAnswers, type SiteAnswer } from '../../../engine-surface/registry';
import { useSurfaceSite } from '../../../engine-surface/site';
import { firstEngineRef, textOf, type SurfaceNode } from '../../../engine-surface/tree';
import type { TaskGraph } from '../model/task-graph';

const COMPONENT = 'AgentRow';
const REFRESH_MS = 5000; // the engine's own rows read an agent's tokens, cost and time this often
const PROPS: Record<string, unknown> = {};

export interface ModAgentRow {
  hidden: boolean;
  title: string | null; // in place of the row's title
  words: string | null; // in place of the row's title and line
}
const OWN: ModAgentRow = { hidden: false, title: null, words: null };

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const wordsOf = (node: SurfaceNode): string => {
  if (typeof node === 'string') return node;
  if (node.type === 'Button') return '';
  if ('children' in node && node.type !== 'Link') return node.children.map(wordsOf).join(node.type === 'Box' || node.type === 'div' ? ' ' : '');
  return textOf(node);
};

export function modAgentRow(answer: SiteAnswer | null): ModAgentRow {
  if (answer === null || !answer.hooked) return OWN;
  const label = answer.rewritten && typeof answer.props.label === 'string' ? oneLine(answer.props.label) : '';
  const words = answer.tree === null || firstEngineRef(answer.tree) !== null ? '' : oneLine(wordsOf(answer.tree));
  return { hidden: answer.props.isHidden === true, title: label || null, words: words || null };
}

export function useModAgentRow(appSessionId: AppSessionId, agentId: AgentId | TaskId, status: string): ModAgentRow {
  const instanceId = agentId as string;
  const answer = useSurfaceSite({ appSessionId, component: COMPONENT, instanceId, props: PROPS });
  const row = useMemo(() => modAgentRow(answer), [answer]);
  const shown = useShown();
  const unhooked = answer?.hooked === false;
  const ticking = answer?.hooked === true && status === 'running' && shown;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => invalidateSession(appSessionId, [{ component: COMPONENT, instanceId }]), REFRESH_MS);
    return () => clearInterval(timer);
  }, [ticking, appSessionId, instanceId]);
  // the agent's status is in the engine's props, not in the ask, so a change of it is asked about here, shown or not
  const asked = useRef(status);
  useEffect(() => {
    if (asked.current === status) return;
    asked.current = status;
    if (!unhooked) invalidateSession(appSessionId, [{ component: COMPONENT, instanceId }]);
  }, [status, unhooked, appSessionId, instanceId]);
  return row;
}

/** Of `agents`, those a mod hides, as the rows mounted now were answered. */
export function useHiddenAgents(appSessionId: AppSessionId, agents: readonly TaskId[]): ReadonlySet<TaskId> {
  const key = useSurfaceAnswers((s) =>
    agents.filter((id) => {
      const at = siteKey({ appSessionId, component: COMPONENT, instanceId: id as string });
      return modAgentRow(s.answers.get(at) ?? s.resting.get(at) ?? null).hidden;
    }).join('\n'));
  return useMemo(() => new Set(key === '' ? [] : (key.split('\n') as TaskId[])), [key]);
}

export const hiddenRunning = (graph: TaskGraph, hidden: ReadonlySet<TaskId>): number => [...hidden].filter((id) => graph.tasks.get(id)?.status === 'running').length;
