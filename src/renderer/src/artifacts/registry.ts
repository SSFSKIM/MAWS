// The editor mount registry (docs/doperpowers/plans/2026-10-12-p3-l-library.md, Decision Log 7; the P3 interface ledger
// §7; parent Decision Log 39): which component edits each artifact kind, wherever an artifact is shown. B, C, D and E
// register their kind's editor here; the panel's Artifacts tool (its record view) and the `artifact` main tab mount the
// kind's `Panel` or `Main` with the artifact, the state the editor keeps for that tab, the tab's X32 scope, under
// which the editor registers its own header (`useEditorHost`), whether the body is on screen (`visible`), and
// `onShown`, which the editor calls once the artifact's content is on screen so the surface records the owner's view.
//
// X32's lifetime rule (the ledger's §5): an editor's `closeGuard` and actions outlive its mounted body, so they must read
// state the tab owns, never a body's component state. `createState` makes that state when a surface starts showing an
// artifact, and `dispose` ends it when the surface stops (the tab closes, the panel goes Back or shows another
// artifact); a body unmounting because its tab went inactive keeps it. The stops the owner makes ask the editor's
// `closeGuard` first (closing the tab, and the panel's Back and re-target), so a replica with unacknowledged edits is not
// dropped by a move the owner did not confirm; `dispose` itself asks nothing (a tab its session took away is disposed
// unasked). The mounting surface asks for it through
// `holdArtifactEditorState` and gives it back through `releaseArtifactEditorState`; the state of an artifact's own tab is
// given back here once no space holds the tab, as the editor host clears its header registration. A move changes neither.
// P4-B3: an artifact going from the Artifacts tool into a tab of its own, and one a removed session leaves unsaved, hand
// the state over (stage, then adopt; below), so nothing is disposed.
import { useLayoutEffect, useRef, useSyncExternalStore, type ComponentType } from 'react';
import { create } from 'zustand';
import { artifactKey } from './machines';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { ArtifactKind } from '@shared/artifacts/entity';
import { tabId } from '@shared/ipc/schema/layout';
import { editorHostKey, editorHostOf, inheritEditorHost, type EditorHostRegistration, type EditorHostScope } from '../panel/editor-host';
import { dropSubject } from '../side/card/store'; // UX wave U5a
import { useLayout } from '../stores/layout';
import { heldTabs, HOME, placeOfTab } from '../stores/spaces';

export interface ArtifactEditorProps<S = unknown> {
  artifactId: string;
  machine: MachineRef;
  state: S; // what the editor's createState made for this tab (undefined without one)
  scope: EditorHostScope; // the tab the editor registers its X32 header under
  // The body is on screen: the panel tab is selected with the panel open, or the main tab is active with the main region
  // shown (not behind a maximized or floating panel). A body that floats things over its content (the comment card)
  // hides them while false.
  visible: boolean;
  // The editor calls it when the artifact's content is first on screen (loaded, not while it loads); idempotent. The
  // surface records the owner's view (`artifacts.markViewed`) once per showing on the first call (Decision Log 15).
  onShown(): void;
}

export interface ArtifactEditorTarget {
  artifactId: string;
  machine: MachineRef;
  kind: ArtifactKind;
  surface: EditorHostScope['surface'];
}

export interface ArtifactEditor<S = unknown> {
  Panel: ComponentType<ArtifactEditorProps<S>>; // the panel tool's record view
  Main?: ComponentType<ArtifactEditorProps<S>>; // an `artifact` main tab; `Panel` when absent
  createState?(target: ArtifactEditorTarget): S;
  dispose?(state: S): void;
  // Whether the state holds anything its host does not have yet, as it is now and not as the header last said it (a header
  // holds "Saving…" back, and says nothing while its body is not mounted). Absent: an editor with nothing to lose.
  unsaved?(state: S): boolean;
  // Puts into `state` the edits `from`, the same artifact's state in another tab, holds; false when it cannot take them all,
  // and then neither has changed.
  take?(state: S, from: S): boolean;
  // P4-B3 (its Decision Log 19): the state was handed to a tab on another surface by a move (`adoptStagedArtifactEditorState`);
  // a state that keeps the surface it was made for follows it here.
  moved?(state: S, target: ArtifactEditorTarget): void;
}

// What `artifactEditorFor` answers: the registration with `Main` filled in.
export type RegisteredArtifactEditor<S = unknown> = ArtifactEditor<S> & { Main: ComponentType<ArtifactEditorProps<S>> };

const useEditors = create<{ editors: Partial<Record<ArtifactKind, RegisteredArtifactEditor>> }>()(() => ({ editors: {} }));

// The last registration of a kind wins; unregistering a registration another has replaced leaves the newer one.
export function registerArtifactEditor<S>(kind: ArtifactKind, editor: ArtifactEditor<S>): () => void {
  const registered = { ...editor, Main: editor.Main ?? editor.Panel } as unknown as RegisteredArtifactEditor;
  useEditors.setState((s) => ({ editors: { ...s.editors, [kind]: registered } }));
  return () => {
    if (useEditors.getState().editors[kind] !== registered) return;
    useEditors.setState((s) => {
      const editors = { ...s.editors };
      delete editors[kind];
      return { editors };
    });
  };
}

export const artifactEditorFor = (kind: ArtifactKind): RegisteredArtifactEditor | null => useEditors.getState().editors[kind] ?? null;

export const useArtifactEditor = (kind: ArtifactKind | null): RegisteredArtifactEditor | null =>
  useEditors((s) => (kind === null ? null : (s.editors[kind] ?? null)));

// ---- the state an editor keeps per tab ---------------------------------------------------------------------------------

// One per scope: the target it was made for, the editor that made it (whose dispose ends it) and the state. Its identity
// stands for one showing of one artifact in one tab, so a surface can key per-showing work on it (markViewed once).
export interface ArtifactEditorHold<S = unknown> {
  readonly artifactId: string;
  readonly machine: MachineRef;
  readonly kind: ArtifactKind;
  readonly editor: ArtifactEditor<S>;
  readonly state: S;
}

const holds = new Map<string, ArtifactEditorHold>();
const keyOf = editorHostKey;

// P3-H (the P3 spec's Decision Log 93): every write to `holds` (a hold made, ended or cleared) is published to the
// renders reading a scope's hold through `useHeldArtifactEditorState`, so the React Compiler cannot keep one read before.
// The listeners hear it in a microtask, coalesced: a hold is made while a surface renders (`holdArtifactEditorState` is
// safe to call in render), where updating another component would be a render-phase update; a render reading meanwhile
// gets the map's current hold all the same.
const holdListeners = new Set<() => void>();
let publishing = false;
function published(): void {
  if (publishing) return;
  publishing = true;
  queueMicrotask(() => {
    publishing = false;
    holdListeners.forEach((listener) => listener());
  });
}
const subscribeHolds = (listener: () => void) => {
  holdListeners.add(listener);
  return () => void holdListeners.delete(listener);
};

function end(key: string): void {
  const hold = holds.get(key);
  if (!hold) return;
  holds.delete(key);
  carried.delete(key); // P4-B3 M5: a view carried to a showing that ended
  published();
  disposeHold(hold, key);
}

function disposeHold(hold: ArtifactEditorHold, key: string): void {
  try {
    hold.editor.dispose?.(hold.state);
  } catch (error) {
    console.error(`[artifacts] disposing the ${hold.kind} editor's state for ${key} failed`, error);
  }
  endCommentsOnceUnshown(hold.artifactId, hold.machine);
}

/** UX wave U5a: how many tabs show the artifact now (a close guard asks about its unsent comment only for the last). */
export const artifactViews = (artifactId: string, machine: MachineRef): number => [...holds.values(), ...stagedHolds()].filter((each) => each.artifactId === artifactId && each.machine === machine).length;

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, §F, decision 17): an artifact no tab shows
// any more ends its unsent comments' passes, for both of its card hosts' kinds (a document withdraws their threads
// through the replica each one holds). Asked once the task's moves are done (a move holds the state staged meanwhile).
function endCommentsOnceUnshown(artifactId: string, machine: MachineRef): void {
  queueMicrotask(() => {
    if (artifactViews(artifactId, machine) === 0) dropSubject('artifact', artifactKey(artifactId, machine));
    // A byte page’s anchor is still keyed by its scheme URL, which has no machine.
    if (![...holds.values(), ...stagedHolds()].some((each) => each.artifactId === artifactId)) dropSubject('artifact-page', artifactId);
  });
}

// The scope's state for this artifact and editor: the one held when the scope already shows them, else one staged by a
// move for the same artifact, kind and editor (the fallback of the hand-off below), else a new one made by the editor's
// createState; the scope's previous one (another artifact, or a replaced editor) is disposed first. Safe to call while
// rendering: asking again returns what is held.
export function holdArtifactEditorState<S>(scope: EditorHostScope, artifactId: string, machine: MachineRef, kind: ArtifactKind, editor: ArtifactEditor<S>): ArtifactEditorHold<S> {
  const key = keyOf(scope);
  const held = holds.get(key);
  if (held && held.artifactId === artifactId && held.machine === machine && held.kind === kind && held.editor === editor) return held as ArtifactEditorHold<S>;
  const waiting = staged.get(artifactKey(artifactId, machine))?.hold;
  if (waiting && waiting.kind === kind && waiting.editor === editor) {
    bindStaged(artifactId, machine, scope); // rendering: the body about to mount registers its own header
    return waiting as ArtifactEditorHold<S>;
  }
  end(key);
  const hold: ArtifactEditorHold<S> = { artifactId, machine, kind, editor, state: editor.createState?.({ artifactId, machine, kind, surface: scope.surface }) as S };
  holds.set(key, hold as ArtifactEditorHold);
  published();
  return hold;
}

// P4-B3 (its Decision Log 19): the hand-off. A move between the panel and a main tab carries the editor's state (the
// replica with every edit typed, acknowledged or not, the deck's slide, the design's viewport) instead of disposing it:
// the source stages its hold, detached from its scope and kept by artifact id, synchronously before it lets go (so its
// release ends nothing), and the target adopts it before React renders it. A hold asked for the same artifact, kind and
// editor in another scope takes a staged one as a fallback. Anything staged and not adopted by the end of the move's task
// is disposed, so a move that stopped half-way leaks nothing.
//
// What goes with the hold: the source's view, captured as it staged (P4-B3 M5), and its header registration, whose close
// guard the target asks before its own body is first drawn.
interface Staged {
  hold: ArtifactEditorHold;
  view: unknown;
  header: EditorHostRegistration | null;
}
const staged = new Map<string, Staged>();
const stagedHolds = (): ArtifactEditorHold[] => [...staged.values()].map(({ hold }) => hold);
let sweeping = false;

function sweepStaged(): void {
  if (sweeping) return;
  sweeping = true;
  setTimeout(() => {
    sweeping = false;
    const left = stagedHolds();
    staged.clear();
    for (const hold of left) disposeHold(hold, `staged:${hold.artifactId}`);
  }, 0);
}

// Detaches the scope's hold into the staging slot of its artifact; false when the scope holds nothing.
export function stageArtifactEditorState(scope: EditorHostScope): boolean {
  const key = keyOf(scope);
  const hold = holds.get(key);
  if (!hold) return false;
  holds.delete(key);
  carried.delete(key);
  published();
  const artifact = artifactKey(hold.artifactId, hold.machine);
  const before = staged.get(artifact);
  if (before) disposeHold(before.hold, `staged:${hold.artifactId}`);
  staged.set(artifact, { hold, view: captureView(key, hold), header: editorHostOf(scope) });
  sweepStaged();
  return true;
}

// Binds the artifact's staged hold to `scope` (ending what the scope held before); false when none is staged.
export function adoptStagedArtifactEditorState(artifactId: string, machine: MachineRef, scope: EditorHostScope): boolean {
  const header = staged.get(artifactKey(artifactId, machine))?.header ?? null;
  if (!bindStaged(artifactId, machine, scope)) return false;
  if (header !== null) inheritEditorHost(scope, header);
  return true;
}

function bindStaged(artifactId: string, machine: MachineRef, scope: EditorHostScope): boolean {
  const artifact = artifactKey(artifactId, machine);
  const waiting = staged.get(artifact);
  if (!waiting) return false;
  staged.delete(artifact);
  const { hold, view } = waiting;
  const key = keyOf(scope);
  end(key);
  holds.set(key, hold);
  if (view !== undefined) carried.set(key, view);
  published();
  try {
    hold.editor.moved?.(hold.state, { artifactId, machine, kind: hold.kind, surface: scope.surface });
  } catch (error) {
    console.error(`[artifacts] moving the ${hold.kind} editor's state to ${key} failed`, error);
  }
  return true;
}

/** Runs `handOver`, which makes `from`'s space `to`'s: the state each of its artifacts' tabs holds goes with the tab. */
export function carryArtifactStates(from: AppSessionId, to: AppSessionId, handOver: () => void): void {
  const tabs = heldTabs(useLayout.getState()).flatMap(({ space, tab }) => (space === from && tab.kind === 'artifact' ? [tab] : []));
  const carried = tabs.filter((tab) => stageArtifactEditorState({ surface: 'main', space: from, tabId: tab.id }));
  handOver();
  for (const { artifactId, machine, id } of carried) adoptStagedArtifactEditorState(artifactId, machine, { surface: 'main', space: to, tabId: id });
}

// P4-B3 M5 (its Decision Log 25): the view carry. A hold carries the editor's state, not what its mounted body shows
// (a document's scroll and selection live only in the editor's view), so a body registers `captureView` under its
// scope while it is mounted, beside its X32 registration; a move captures it as the source stages its hold (the body
// still mounted), the memento travels with the hold, and the target's first mount takes it once (`takeCarriedView`),
// restoring after its content is drawn. A capture that throws carries nothing; the move goes on.
const captures = new Map<string, () => unknown>();
const carried = new Map<string, unknown>();

function captureView(key: string, hold: ArtifactEditorHold): unknown {
  try {
    return captures.get(key)?.();
  } catch (error) {
    console.error(`[artifacts] capturing the ${hold.kind} editor's view for ${key} failed`, error);
    return undefined;
  }
}

// Registers what the body in `scope` would need to come back to the same place; returns the removal (a stale removal,
// after another registration replaced it, leaves the newer one).
export const registerArtifactViewCapture = (scope: EditorHostScope, capture: () => unknown): (() => void) => captureUnder(keyOf(scope), capture);
function captureUnder(key: string, capture: () => unknown): () => void {
  captures.set(key, capture);
  return () => {
    if (captures.get(key) === capture) captures.delete(key);
  };
}

// The same, for a body: registered while it is mounted, calling the latest render's capture.
export function useArtifactViewCapture(scope: EditorHostScope, capture: () => unknown): void {
  const key = keyOf(scope);
  const latest = useRef(capture);
  useLayoutEffect(() => {
    latest.current = capture;
  });
  useLayoutEffect(() => captureUnder(key, () => latest.current()), [key]);
}

// The view a move carried to `scope`, once (undefined when none): the target body's first mount restores it.
export function takeCarriedView(scope: EditorHostScope): unknown {
  const key = keyOf(scope);
  const view = carried.get(key);
  carried.delete(key);
  return view;
}

// What the scope holds now, if anything: a surface that cannot confirm the artifact for a moment (its host unreachable)
// keeps showing the editor it was showing from this.
export const heldArtifactEditorState = (scope: EditorHostScope): ArtifactEditorHold | null => holds.get(keyOf(scope)) ?? null;

// The same, for a render: re-rendered at every hold and release (P3-H, Decision Log 93).
export const useHeldArtifactEditorState = (scope: EditorHostScope): ArtifactEditorHold | null =>
  useSyncExternalStore(subscribeHolds, () => heldArtifactEditorState(scope));

/** Whether the scope's editor holds anything its host does not have yet, drawn or not. */
export function artifactUnsaved(scope: EditorHostScope): boolean {
  const hold = heldArtifactEditorState(scope);
  return hold?.editor.unsaved?.(hold.state) === true;
}

/** Puts the edits `from`'s editor holds into `into`'s, of the same artifact; false, with neither changed, when they cannot all go. */
export function takeArtifactEdits(into: EditorHostScope, from: EditorHostScope): boolean {
  const [to, source] = [heldArtifactEditorState(into), heldArtifactEditorState(from)];
  return to !== null && source !== null && to.editor === source.editor && to.editor.take?.(to.state, source.state) === true;
}

// The surface stopped showing an artifact in this scope (the panel went Back or its tab went, a main tab shows a notice).
export function releaseArtifactEditorState(scope: EditorHostScope): void {
  end(keyOf(scope));
}

// A main-kind tab's held state whose tab no space holds any more is disposed, whatever closed it; a tab moving between
// places, and one whose space is not shown, keeps it.
const MAIN_PREFIX = 'main:';
useLayout.subscribe((state, before) => {
  if (state.main === before.main && state.spaces === before.spaces && state.panelBySession === before.panelBySession && state.panelHome === before.panelHome) return;
  // a removed session's unsaved artifact, whose tab the home space took: its state goes with it (`shell/unsaved.ts`)
  for (const { artifactId, machine } of stagedHolds()) {
    const id = tabId({ kind: 'artifact', artifactId, machine });
    const scope: EditorHostScope = { surface: 'main', space: HOME, tabId: id };
    if (!holds.has(keyOf(scope)) && placeOfTab(before, HOME, id) === null && placeOfTab(state, HOME, id) !== null) adoptStagedArtifactEditorState(artifactId, machine, scope);
  }
  const held = [...holds.keys()].filter((key) => key.startsWith(MAIN_PREFIX));
  if (held.length === 0) return;
  const open = new Set(heldTabs(state).map(({ space, tab }) => keyOf({ surface: 'main', space, tabId: tab.id })));
  for (const key of held) if (!open.has(key)) end(key);
});

// A space left with artifacts in view: their bodies go with it, so each one's view is kept for its next mount there.
useLayout.subscribe((state, before) => {
  if (state.shown === before.shown) return;
  for (const key of captures.keys()) {
    const hold = holds.get(key);
    const view = hold === undefined ? undefined : captureView(key, hold);
    if (view !== undefined) carried.set(key, view);
  }
});

// Tests: no editors and no held state (nothing disposed).
export function resetArtifactEditors(): void {
  holds.clear();
  staged.clear();
  captures.clear();
  carried.clear();
  published();
  useEditors.setState({ editors: {} });
}
