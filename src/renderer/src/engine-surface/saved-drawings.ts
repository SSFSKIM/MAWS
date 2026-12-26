// What a session's mods had on screen, kept across a restart of the app (the owner, 2026-12-23): the drawings around the
// message box and in the panes, the status lines and the look of each session that has any, saved a moment after they
// change and as the window goes, and read back as resting drawings when the session is shown again (registry.ts: visible,
// pressable, waking the session). Marks on transcript rows are not kept: the rows stand as MAWS draws them until the
// session wakes. What the person typed never leaves the window (`savedSites`).
import { useEffect } from 'react';
import { SAVED_PLACES, SAVED_TEXT_MAX, SavedDrawingsSchema, type SavedDrawings } from '@shared/engine/saved-drawings';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { useLooks, type Look } from '../look/looks';
import { useSessions } from '../stores/sessions';
import { restoreStatus, savedStatus, useModSaid } from './mod-said';
import { restoreSites, savedSites, useSurfaceAnswers } from './registry';

const SAVED: ReadonlySet<string> = new Set(SAVED_PLACES);
export const SAVE_MS = 5_000; // at most one write of a session's in this time, however often its mods draw

let client: MawsBridge | null = null;
const read = new Map<AppSessionId, 'reading' | 'read'>(); // a session's file is read before it is written over
const written = new Map<AppSessionId, string | null>(); // what each file holds, as far as this window knows
const due = new Map<AppSessionId, ReturnType<typeof setTimeout>>();

const attached = (id: AppSessionId): boolean => {
  const status = useSessions.getState().engine.get(id);
  return status?.process === 'ready' && status.uiSurface !== undefined;
};

function textOf(id: AppSessionId): string | null {
  const status = savedStatus(id);
  const look = useLooks.getState().looks.get(id);
  const saved: SavedDrawings = { version: 1, sites: savedSites(id), status, ...(look && { look: { ...look, sound: undefined } }) }; // JSON leaves the sound out
  if (saved.sites.length === 0 && status.length === 0 && look === undefined) return null;
  let text = JSON.stringify(saved);
  if (text.length > SAVED_TEXT_MAX) delete saved.look; // its pictures
  // the largest go first, so that one huge pane does not cost the session its band
  for (const site of [...saved.sites].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)) {
    text = JSON.stringify(saved);
    if (text.length <= SAVED_TEXT_MAX) break;
    saved.sites = saved.sites.filter((other) => other !== site);
  }
  text = JSON.stringify(saved);
  return text.length <= SAVED_TEXT_MAX ? text : null;
}

function put(id: AppSessionId, text: string | null): void {
  if (client === null || written.get(id) === text) return;
  written.set(id, text);
  void client.invoke('layout.keepDrawings', { session: id, text }).then((result) => !result.ok && console.warn(`[engine-surface] what a session's mods drew was not kept: ${result.error.message}`));
}

function save(id: AppSessionId): void {
  clearTimeout(due.get(id));
  due.delete(id);
  if (read.get(id) === 'read') put(id, textOf(id));
}
function soon(id: AppSessionId): void {
  if (due.has(id)) return;
  void restore(id);
  due.set(id, setTimeout(() => save(id), SAVE_MS));
}

/** Reads back, once, what the session's mods had on screen when the app last ran. */
async function restore(id: AppSessionId): Promise<void> {
  if (client === null || read.has(id)) return;
  read.set(id, 'reading');
  const asked = client;
  const result = await asked.invoke('layout.readDrawings', { session: id });
  if (client !== asked || read.get(id) !== 'reading') return;
  read.set(id, 'read');
  const text = result.ok ? result.value.text : null;
  written.set(id, text);
  if (text === null) return;
  if (useSessions.getState().records.get(id)?.archived) return put(id, null);
  let saved: SavedDrawings;
  try {
    saved = SavedDrawingsSchema.parse(JSON.parse(text));
  } catch {
    return; // another build's, or not whole: the next save takes its place
  }
  const live = attached(id);
  restoreSites(id, saved.sites, live);
  restoreStatus(id, saved.status, live);
  if (!live && saved.look && /* a running engine is asked for its own */ !useLooks.getState().looks.has(id)) useLooks.setState(({ looks }) => ({ looks: new Map(looks).set(id, saved.look as Look) }));
}

/** For a place that shows a session's mods: what they last drew there is read back. */
export function useSavedDrawings(appSessionId: AppSessionId | null): void {
  useEffect(() => {
    if (appSessionId !== null) void restore(appSessionId);
  }, [appSessionId]);
}

const changed = <V>(now: ReadonlyMap<string, V>, before: ReadonlyMap<string, V>, tell: (key: string) => void): void => {
  if (now === before) return;
  for (const [key, value] of now) if (before.get(key) !== value) tell(key);
  for (const key of before.keys()) if (!now.has(key)) tell(key);
};

export function connectSavedDrawings(bridge: MawsBridge): () => void {
  client = bridge;
  const site = (key: string) => {
    const [id, component] = key.split('\u0000');
    if (SAVED.has(component!)) soon(id as AppSessionId);
  };
  const session = (id: string) => soon(id as AppSessionId);
  const offs = [
    useSurfaceAnswers.subscribe((s, before) => {
      changed(s.answers, before.answers, site);
      changed(s.resting, before.resting, site);
    }),
    useModSaid.subscribe((s, before) => changed(s, before, session)),
    useLooks.subscribe((s, before) => changed(s.looks, before.looks, session)),
    bridge.on('session.removed', ({ appSessionId }) => {
      const id = appSessionId as AppSessionId;
      clearTimeout(due.get(id));
      due.delete(id);
      read.set(id, 'read');
      put(id, null);
    }),
  ];
  const saveAll = () => { for (const id of [...due.keys()]) save(id); };
  window.addEventListener('beforeunload', saveAll);
  return () => {
    saveAll();
    window.removeEventListener('beforeunload', saveAll);
    for (const off of offs) off();
    client = null;
    read.clear();
    written.clear();
  };
}
