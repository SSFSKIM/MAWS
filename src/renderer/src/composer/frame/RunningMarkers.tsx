// What runs in a started session, at the right end of the row under the composer (the owner's note of 2026-12-22): one
// marker per kind, its mark and count, a press opening the panel that lists it. The counts, their sources and the
// openers are the side cards' (`panel/summary/{Subagents,BackgroundWork}.tsx`), so the three never disagree. There is no
// elapsed time here, so no clock. The markers are the row's first to give up room: one that no longer fits wraps under
// the row's one line and is not seen, and the folder and branch keep their full width until none is left. The keyboard still
// reaches such a marker, which scrolls into sight while it has the focus.
import type { ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useHoldsWhileShown, useWhileShown } from '../../app/shown';
import { openBackground, openBackgroundTask, useBackgroundGraph } from '../../panel/summary/BackgroundWork';
import { openSubagents } from '../../panel/summary/Subagents';
import { KindMark, SubagentsIcon } from '../../tools/agents/marks';
import { backgroundRunning, runningAgents, type TaskKind } from '../../tools/agents/model/task-graph';
import { useTaskGraph } from '../../tools/agents/store';
import { NamedGlyph } from '../../ui/glyph';
import { RUNNING_MARKERS } from '../copy';

const graphStore = readable(useTaskGraph);
const KINDS = ['shell', 'monitor', 'workflow', 'other'] as const satisfies readonly TaskKind[];
const MARKER = 'inline-flex h-7.5 shrink-0 items-center gap-1 rounded-md px-1.5 text-ui-sm text-fg-muted tabular-nums outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2';

export function RunningMarkers({ appSessionId }: { appSessionId: AppSessionId }) {
  useHoldsWhileShown([appSessionId], () => useTaskGraph.getState().watch(appSessionId)); // the side cards may be off
  const agents = useWhileShown(graphStore, (s) => {
    const graph = s.entries.get(appSessionId)?.graph;
    return graph === undefined ? 0 : runningAgents(graph);
  });
  const tasks = backgroundRunning(useBackgroundGraph(appSessionId));
  if (agents === 0 && tasks.length === 0) return null;
  const marker = (kind: keyof typeof RUNNING_MARKERS, count: number, mark: ReactNode, open: () => void) => (
    <NamedGlyph key={kind} label={RUNNING_MARKERS[kind](count)} className={MARKER} onClick={open}>
      {mark}
      <span aria-hidden>{count}</span>
    </NamedGlyph>
  );
  return (
    <div data-running-markers className="ml-auto flex h-7.5 min-w-0 shrink-[1000000] flex-wrap justify-end overflow-hidden" onBlur={(event) => { event.currentTarget.scrollTop = 0; }}>
      {/* holds the first line, so a lone marker wraps out of sight too rather than being cut */}
      <span aria-hidden className="h-7.5 w-0" />
      {agents > 0 && marker('agent', agents, <SubagentsIcon className="size-3.5" />, () => openSubagents(appSessionId))}
      {KINDS.map((kind) => {
        const running = tasks.filter((node) => node.kind === kind);
        return running.length > 0 && marker(kind, running.length, <KindMark kind={kind} />, () => (running.length === 1 ? openBackgroundTask(appSessionId, running[0]!) : openBackground(appSessionId)));
      })}
    </div>
  );
}
