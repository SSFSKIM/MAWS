// What an open of an artifact asks its editor for (P3-L M6b; E2's `openDeliverable(…, version)` before the cutover; fix
// wave 2: every open says which version, `ArtifactOpenAt`; P4-B4: and the place a link's fragment or `show_pane`'s `at`
// names, `ArtifactLocation`). An open is of one tab, and the editor of that artifact in it takes the request, whether it is
// mounting now (the panel's record view opening, a tab made or shown again) or already shows the artifact, once it can act on
// it (its versions read, its document bound), however long that takes: another tab of the artifact, in this space or in
// another, leaves it. A tab has one open request: its next open supersedes it (a version-less open asks for the latest), an
// open the owner's guard refused cancels its own, and a tab that goes takes its request with it, so none is left for a later,
// unrelated mount to take. No wall-clock lapse.
//
// A location's `version` is a retained version's id (what `artifact_read` lists), unlike `ArtifactOpenAt`'s `version`, a
// place number; when present it names the version shown.
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { MachineRef } from '@shared/machine/ref';
import type { ArtifactLocation } from '@shared/artifacts/link';
import type { ArtifactOpenAt } from '../../../artifacts/open-at';
import { editorHostKey, scopeOfTab, type EditorHostScope } from '../../../panel/editor-host';
import { useLayout } from '../../../stores/layout';
import { heldTabs } from '../../../stores/spaces';

export interface OpenRequest {
  serial: number;
  artifactId: string;
  machine: MachineRef;
  at: ArtifactOpenAt;
  location?: ArtifactLocation; // P4-B4: absent when the open names no place
}

const store = createStore<{ requests: ReadonlyMap<string, OpenRequest> }>()(() => ({ requests: new Map() })); // by the tab asked
let serials = 0;

const without = (key: string): void => {
  const requests = new Map(store.getState().requests);
  if (requests.delete(key)) store.setState({ requests });
};
const keyOfSerial = (serial: number): string | undefined => [...store.getState().requests].find(([, request]) => request.serial === serial)?.[0];

// Asks the editor in the tab `scope` names; answers the request's serial, for `cancelOpenRequest`.
export function requestArtifactOpen(artifactId: string, machine: MachineRef, at: ArtifactOpenAt, scope: EditorHostScope, location?: ArtifactLocation): number {
  const serial = ++serials;
  store.setState(({ requests }) => ({ requests: new Map(requests).set(editorHostKey(scope), { serial, artifactId, machine, at, ...(location !== undefined && { location }) }) }));
  return serial;
}

// The open that asked was refused: its request goes, unless a later open of the tab already superseded it.
export const cancelOpenRequest = (serial: number): void => void takeOpenRequest(serial);

// P4-B3: an open that carries its viewer's state (a move between surfaces) asks for no version, and an ask still left for
// that artifact in that tab goes, so the moved viewer keeps the version it shows. P4-B4 (at the B3 merge): the open
// request carries a link's place too, which goes with it: a moved viewer keeps its place as well.
export function withdrawVersionRequest(artifactId: string, machine: MachineRef, scope: EditorHostScope): void {
  const key = editorHostKey(scope);
  const request = store.getState().requests.get(key);
  if (request?.artifactId === artifactId && request.machine === machine) without(key);
}

// The request the editor of this artifact copy in the tab `scope` names should take, or null.
export function useOpenRequest(artifactId: string, machine: MachineRef, scope: EditorHostScope): OpenRequest | null {
  const key = editorHostKey(scope);
  return useStore(store, ({ requests }) => {
    const request = requests.get(key);
    return request?.artifactId === artifactId && request.machine === machine ? request : null;
  });
}

// Takes the request (once): true when it was still its tab's open request.
export function takeOpenRequest(serial: number): boolean {
  const key = keyOfSerial(serial);
  if (key === undefined) return false;
  without(key);
  return true;
}

// A tab that goes takes its request with it. One asked just before its tab is made is not one that went.
useLayout.subscribe((state, before) => {
  if (store.getState().requests.size === 0) return;
  if (state.main === before.main && state.spaces === before.spaces && state.panelBySession === before.panelBySession && state.panelHome === before.panelHome && state.panelPinned === before.panelPinned) return;
  const keysOf = (layout: typeof state) => new Set(heldTabs(layout).map(({ space, tab }) => editorHostKey(scopeOfTab(space, tab))));
  const [was, now] = [keysOf(before), keysOf(state)];
  for (const key of store.getState().requests.keys()) if (was.has(key) && !now.has(key)) without(key);
});

export const resetOpenRequests = (): void => store.setState({ requests: new Map() });
