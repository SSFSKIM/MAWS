// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md, "What takes the whole conversation"): under
// a list made of what this window has loaded of a session, that earlier ones aren't in it, how many where the host counts
// them, and the way to load them: the launch's pages, until the list has grown or there are none. Nothing of a session
// whose launch is all here.
import { useEffect, useRef, useState } from 'react';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { LaunchTally, OpeningShort } from '@shared/ipc/schema/session';
import { ipc } from '../ipc/client';
import { useTranscriptStore } from '../stores/transcript';
import { readable, useHoldsWhileShown, useWhileShown } from '../app/shown';
import { partOf, readOn } from './open-launch';

export const EARLIER = {
  notLoaded: (n: number | null) => (n === null ? 'Earlier ones aren’t loaded' : n === 1 ? '1 earlier one isn’t loaded' : `${n} earlier ones aren’t loaded`),
  load: 'Load',
  loading: 'Loading earlier ones',
  failed: 'Earlier ones didn’t load',
  retry: 'Retry',
};

const transcripts = readable(useTranscriptStore);
/** Whether this window holds the session's launch from a place on. */
export const useHeldInPart = (appSessionId: AppSessionId): boolean => useWhileShown(transcripts, (s) => s.entries[appSessionId]?.state.from !== undefined);

// ---- The host's own count of a launch, replaced whole each time it says it

const tallies = createStore<Record<string, LaunchTally | null>>(() => ({}));
const watched = new Map<string, { count: number; off(): void }>();

export function watchTally(client: Pick<MawsBridge, 'invoke' | 'on'>, appSessionId: AppSessionId): () => void {
  const known = watched.get(appSessionId);
  if (known !== undefined) known.count += 1;
  else {
    let said = false;
    const keep = (tally: LaunchTally | null) => tallies.setState({ [appSessionId]: tally });
    const off = client.on('session.tally', (told) => {
      if (told.appSessionId !== appSessionId) return;
      said = true;
      keep(told.tally);
    });
    watched.set(appSessionId, { count: 1, off });
    // the read is what has the host say it from then on; an older one doesn't know it
    void client.invoke('session.tally', { appSessionId }).then((answer) => void (answer.ok && !said && watched.has(appSessionId) && keep(answer.value.tally)));
  }
  let held = true;
  return () => {
    const entry = watched.get(appSessionId);
    if (!held || entry === undefined) return;
    held = false;
    entry.count -= 1;
    if (entry.count > 0) return;
    entry.off();
    watched.delete(appSessionId);
    tallies.setState({ [appSessionId]: null });
  };
}

/** The host's count of what the session did, while its launch isn't all here; null of any other, and where the host has none. */
export function useLaunchTally(appSessionId: AppSessionId): LaunchTally | null {
  const inPart = useHeldInPart(appSessionId);
  useHoldsWhileShown(inPart ? [appSessionId] : [], (key) => watchTally(ipc, key as AppSessionId));
  const tally = useStore(tallies, (s) => s[appSessionId] ?? null);
  return inPart && tally !== null && tally.launchId === partOf(ipc, appSessionId)?.launchId ? tally : null;
}

/** How many of the launch's agents this window has nothing of. */
export function agentsNotHere(appSessionId: AppSessionId, tally: LaunchTally | null): number | null {
  const part = tally === null ? null : partOf(ipc, appSessionId);
  if (tally === null || part === null) return null;
  const here = new Set<string>();
  const of = (type: string | null | undefined) => type === 'local_agent' || type === 'subagent';
  for (const event of part.events) {
    if (event.kind === 'subagent.started' || (event.kind === 'task.started' && of(event.taskType))) here.add(event.taskId);
    else if (event.kind === 'subagent.progress') here.add(event.taskId);
    else if (event.kind === 'tasks.snapshot') for (const task of event.tasks) if (of(task.taskType)) here.add(task.taskId);
  }
  return Math.max(0, Object.values(tally.agents).reduce((sum, n) => sum + n, 0) - here.size);
}

/** Of a sort of thing that is open, how many the host left out for want of room, with `here` of them here; mostly none. */
export function useLeftOut(appSessionId: AppSessionId, sort: keyof OpeningShort, here: number): number {
  const all = useHeldInPart(appSessionId) ? partOf(ipc, appSessionId)?.short[sort] : undefined;
  return all === undefined ? 0 : Math.max(0, all - here);
}

// ---- The line

/** `count`: how many there are now, by which a page that brought none is gone past. `missing`: how many are not here, where that is known. `onLoad`: before they are asked for. */
export function EarlierNote({ appSessionId, count, missing = null, className = '', onLoad }: { appSessionId: AppSessionId; count: number; missing?: number | null; className?: string; onLoad?: () => void }) {
  const inPart = useHeldInPart(appSessionId);
  const [state, setState] = useState<'rest' | 'loading' | 'failed'>('rest');
  const now = useRef(count);
  useEffect(() => void (now.current = count), [count]);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  if (!inPart || missing === 0) return null;
  const load = async () => {
    setState('loading');
    onLoad?.();
    const before = now.current;
    try {
      while (!gone.current && now.current <= before && (await readOn(ipc, appSessionId)) === 'read') await new Promise((resolve) => setTimeout(resolve, 50)); // by when the list has drawn it
      setState('rest');
    } catch {
      setState('failed');
    }
  };
  return (
    <p role="status" data-earlier-note={state} className={`m-0 flex min-h-6 items-center gap-1.5 text-ui-sm text-fg-muted ${className}`}>
      <span className="min-w-0 truncate">{state === 'loading' ? EARLIER.loading : state === 'failed' ? EARLIER.failed : EARLIER.notLoaded(missing)}</span>
      {state !== 'loading' && (
        <button type="button" onClick={() => void load()} className="shrink-0 rounded-sm px-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
          {state === 'failed' ? EARLIER.retry : EARLIER.load}
        </button>
      )}
    </p>
  );
}
