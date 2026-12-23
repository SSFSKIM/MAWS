// The panes MAWS keeps though no mod has opened them (mod client repair, 2026-12-23): a pane only a command opens is not
// opened again by the mod of a session that wakes, yet the engine draws a pane for whoever asks, open or not, its elements
// act, and it says when that drawing is stale (seen on 2.1.357). So the tab of a pane that rested is asked for, and stays
// where its mod still draws it, until the person closes it. One that Escape closes is a question its command was asking,
// which went with the engine (cua's `/secret` would draw a field that stores nothing), so it is not kept. The engine knows of no such
// pane, so nothing else is told it (its scroll, its focus: "no such site"). One its mod draws nothing in without its command is gone, as before.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { useLayout } from '../stores/layout';
import { toolRefs } from '../stores/spaces';
import { askUnmounted, retainSite, siteKey, useSurfaceAnswers, type SiteAddress } from './registry';
import { drawsEngine } from './tree';

export const HELD_ANSWER_MS = 3_000; // a mod may draw once before it has read its own state
const MOUNT_MS = 300; // its tab, on screen, asks by itself, with its own size

// asked: not known yet; stays: its mod drew it; gone: it did not in time (it stays after all if it does before its tab goes).
type Held = 'asked' | 'stays' | 'gone';
export const useHeldPanes = create<ReadonlyMap<string, Held>>(() => new Map());

interface Trial {
  address: SiteAddress;
  release: () => void;
  timers: ReturnType<typeof setTimeout>[];
}
const trials = new Map<string, Trial>();
let unfollow: (() => void) | null = null;

const put = (key: string, held: Held | null): void => {
  const next = new Map(useHeldPanes.getState());
  if (held === null) next.delete(key);
  else next.set(key, held);
  useHeldPanes.setState(next, true);
};
function end(key: string): void {
  const trial = trials.get(key);
  if (!trial) return;
  trials.delete(key);
  trial.timers.forEach(clearTimeout);
  trial.release();
  if (trials.size > 0) return;
  unfollow?.();
  unfollow = null;
}
function look(): void {
  for (const key of [...trials.keys()]) {
    const answer = useSurfaceAnswers.getState().answers.get(key);
    if (answer?.hooked !== true || drawsEngine(answer.tree)) continue;
    put(key, 'stays');
    end(key);
  }
}

/** What such a pane is asked with where nothing on screen says better and it was never drawn. */
export const unopenedProps = (title: string): Record<string, unknown> => ({ title, isFocused: false, placement: 'dock', view: {} });

export const heldPane = (address: SiteAddress): Held | undefined => useHeldPanes.getState().get(siteKey(address));

const isDialog = ({ appSessionId, instanceId }: SiteAddress): boolean => {
  const layout = useLayout.getState();
  return toolRefs(layout, appSessionId).some(({ id }) => {
    const pane = (layout.panelParams[id] as { pane?: { id?: string; dialog?: boolean } } | undefined)?.pane;
    return pane?.id === instanceId && pane.dialog === true;
  });
};

/** Asks the session's engine, attached, for a pane no mod has opened there; once for each start of the session. */
export function holdPane(client: MawsBridge, address: SiteAddress, title: string): void {
  const key = siteKey(address);
  if (useHeldPanes.getState().has(key) || isDialog(address)) return;
  trials.set(key, {
    address,
    release: retainSite(client, address),
    timers: [
      setTimeout(() => askUnmounted(address, unopenedProps(title)), MOUNT_MS),
      setTimeout(() => { if (heldPane(address) === 'asked') put(key, 'gone'); }, HELD_ANSWER_MS),
    ],
  });
  unfollow ??= useSurfaceAnswers.subscribe(look);
  put(key, 'asked');
}

/** The pane is a mod's again, or its tab goes. */
export function letGo(address: SiteAddress): void {
  const key = siteKey(address);
  end(key);
  if (useHeldPanes.getState().has(key)) put(key, null);
}
/** The session's engine has gone, or every session's (null). */
export function letGoAll(appSessionId: AppSessionId | null): void {
  for (const key of [...useHeldPanes.getState().keys()]) {
    if (appSessionId !== null && !key.startsWith(`${appSessionId}\u0000`)) continue;
    end(key);
    put(key, null);
  }
}
