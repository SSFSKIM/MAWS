// P3-G (§D4.1 to §D4.4): one mark-up session at a time, over a tab's surface. Start takes the still
// before anything is drawn (so neither capture route sees the overlay) and freezes the surface; the overlay
// (MarkupLayer) draws over the still; Add to chat composites and adds it to the shown session's draft (never replacing
// it), ending the session only once the composer took it; Escape, the surface unmounting, the tab going out of view
// (a tab switch, the sidebar closing) discard. The page or artifact is never changed.
import { create } from 'zustand';
import { nameSlot } from '@shared/engine/grant'; // ticket 733a
import type { AppSessionId } from '@shared/graph/ids';
import type { CapturedImage } from '@shared/markup/image';
import { oneLine } from '../composer/editor/mention-text'; // board ticket 739
import type { EditorHostScope } from '../panel/editor-host';
import { shownSession } from '../panel/host';
import { queueComposerAttachment, useComposerStore } from '../stores/composer';
import { pageOpen, useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { mainInView, sideInView } from '../stores/spaces';
import { compositeMarkup } from './composite';
import type { Mark } from './drawing';
import { coverMarkupSurface, markupSurfaceOf, onMarkupSurfaceRemoved, type MarkupSurface } from './surface';

export const MARKUP_COPY = {
  markUp: 'Mark up',
  noSession: 'Open a session to mark up',
  captureFailed: 'Couldn’t capture this page',
  addFailed: 'Couldn’t add the mark-up to the chat',
  composerBusy: 'The composer is busy — try again in a moment',
  layer: 'Mark-up',
  tools: 'Mark-up tool',
  inks: 'Ink colour',
  undo: 'Undo', // the word cut (T124): the icon's tooltip whether or not it is greyed
  clear: 'Clear',
  moveToolbar: 'Move mark-up toolbar', // the drag handle's accessible name
  move: 'Move', // the word cut (T125): its tooltip
  cancel: 'Cancel',
  addToChat: 'Add to chat',
  text: 'Mark-up text',
  draft: (label: string) => `Mark-up of ${nameSlot(label)} `, // ticket 733a: a page's title or address, by the name's rule
};

export interface MarkupSession {
  id: number;
  scope: EditorHostScope;
  surface: MarkupSurface;
  still: CapturedImage;
  label: string;
  size: { width: number; height: number }; // the surface's CSS size when the still was taken: the marks' space
}

export const useMarkup = create<{ session: MarkupSession | null }>()(() => ({ session: null }));

let starting = false;
let serial = 0;
let unwatch: (() => void) | null = null;
let focusBefore: HTMLElement | null = null;
let uncover: (() => void) | null = null; // the surface and the layers over it made live again
let discarded = new AbortController(); // aborts when the session ends: a delivery still pending lands nothing

// The tool in view in the right sidebar, else the one in front in the main area (a tool stands in either place).
const toolInFront = (): EditorHostScope | null => {
  const state = useLayout.getState();
  const tool = [...sideInView(state), ...mainInView(state)].find((tab) => tab.kind === 'tool');
  return tool === undefined ? null : { surface: 'panel', tabId: tool.id };
};

// Mark up (the header's button, the palette's `markup.start`): the surface of the tool in front, unless another session
// runs, no session is shown (nothing to attach to), or the tool is not in view.
export async function startMarkup(scope: EditorHostScope | null = toolInFront()): Promise<void> {
  if (starting || useMarkup.getState().session !== null || scope === null) return;
  if (shownSession() === null || !current(scope)) return;
  starting = true;
  let taken: Taken | null;
  try {
    taken = await takeStill(scope);
  } finally {
    starting = false;
  }
  if (taken === null) return;
  const { surface, element, box, still } = taken;
  if (still === null) {
    toast({ level: 'warning', text: MARKUP_COPY.captureFailed, actions: [], dismissible: true });
    return;
  }
  if (markupSurfaceOf(scope) !== surface || !current(scope)) {
    surface.end(); // the surface went (or the tab changed) while its still was taken
    return;
  }
  focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  uncover = coverMarkupSurface(element);
  discarded = new AbortController();
  useMarkup.setState({ session: { id: ++serial, scope, surface, still, label: surface.label(), size: { width: box.width, height: box.height } } });
  watch(scope, surface);
}

type Taken = { surface: MarkupSurface; element: HTMLElement; box: DOMRect; still: CapturedImage | null };

// The scope's surface and its still (null when the capture failed), or null when there is no surface to mark up.
// UX wave U7b (M6, decision 6): Mark up leaves a page first. A viewer behind a page is not visible and registers no
// surface, so the surface is resolved only once the side column it marks up is drawn again (two frames: one the
// compositor has drawn). When none appears then, the page stays closed and nothing else happens.
async function takeStill(scope: EditorHostScope): Promise<Taken | null> {
  if (pageOpen(useLayout.getState())) {
    useLayout.getState().closeDestination();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }
  const surface = markupSurfaceOf(scope);
  const element = surface?.element() ?? null;
  const box = element?.getBoundingClientRect();
  if (!surface || !element || !box || box.width < 1 || box.height < 1) return null;
  try {
    return { surface, element, box, still: await surface.begin() };
  } catch (error) {
    console.warn('[markup] the still was not taken:', error instanceof Error ? error.message : error);
    return { surface, element, box, still: null };
  }
}

// A tab's surface stays live while the tab is in view in its place, whichever tab is active.
function current(scope: EditorHostScope): boolean {
  const state = useLayout.getState();
  return [...sideInView(state), ...mainInView(state)].some((tab) => tab.id === scope.tabId);
}

function watch(scope: EditorHostScope, surface: MarkupSurface): void {
  const offLayout = useLayout.subscribe(() => {
    if (!current(scope)) endMarkup();
  });
  const offRemoved = onMarkupSurfaceRemoved((gone) => {
    if (gone === surface) endMarkup();
  });
  unwatch = () => {
    offLayout();
    offRemoved();
  };
}

// The session ends: the surface unfrozen once. `restoreFocus` (a discard, a queued picture) gives the keyboard back
// where it was.
function finish(restoreFocus: boolean): MarkupSession | null {
  const session = useMarkup.getState().session;
  if (session === null) return null;
  unwatch?.();
  unwatch = null;
  uncover?.(); // before any focus goes back under it
  uncover = null;
  discarded.abort();
  useMarkup.setState({ session: null });
  session.surface.end();
  const before = focusBefore;
  focusBefore = null;
  if (restoreFocus && before?.isConnected) before.focus({ preventScroll: true });
  return session;
}

// Escape, Cancel, the surface going, a tab switch, the panel collapsing: everything is discarded, nothing attached.
export function endMarkup(): void {
  finish(true);
}

// Add to chat: the still and the marks as one picture, added to the shown session's draft with the label. The session
// ends once the picture is delivered; a composer that refuses it (busy) leaves the overlay and its drawing, with a toast.
export async function addMarkupToChat(marks: readonly Mark[], render: typeof compositeMarkup = compositeMarkup): Promise<void> {
  const session = useMarkup.getState().session;
  if (session === null) return;
  let picture: Blob;
  try {
    picture = await render(session.still, marks, session.size.width);
  } catch (error) {
    console.warn('[markup] the composite failed:', error instanceof Error ? error.message : error);
    if (useMarkup.getState().session === session) finish(true);
    toast({ level: 'warning', text: MARKUP_COPY.addFailed, actions: [], dismissible: true });
    return;
  }
  if (useMarkup.getState().session !== session) return; // discarded meanwhile
  const target = shownSession();
  const delivered = target === null ? null : await deliver(target, picture, session.label, discarded.signal);
  if (delivered === 'discarded') return; // Escape, Cancel or another ending while the composer was asked: nothing landed
  if (delivered === 'refused') {
    toast({ level: 'warning', text: MARKUP_COPY.composerBusy, actions: [], dismissible: true });
    return;
  }
  // The composer that took the picture has the keyboard, once the session ended (it may lie under the overlay, in the
  // floating card, inert until then); queued for the session's next composer (none mounted, the card a pill), the
  // keyboard goes back where it was, as on a discard (P3-F, F-shell).
  if (useMarkup.getState().session === session) finish(delivered !== 'taken');
  if (delivered === 'taken') useComposerStore.getState().focusTargets.get(target!)?.focusEditor();
}

// The picture to the session's mounted composer, which adds it to its draft and takes the label at the caret (`taken`;
// the caller gives it the keyboard), or (none mounted, or it went while it was asked) to the composer store's queue,
// which the session's next composer drains (`queued`). `refused`: a composer still mounted would not take it (a send in
// flight). `discarded`: the session ended while the composer was asked; `signal` told the composer to stop, so nothing
// was attached, and nothing is inserted or queued.
async function deliver(appSessionId: AppSessionId, picture: Blob, label: string, signal: AbortSignal): Promise<'taken' | 'queued' | 'refused' | 'discarded'> {
  const name = picture.type === 'image/jpeg' ? 'mark-up.jpg' : 'mark-up.png';
  const file = new File([picture], name, { type: picture.type });
  const text = MARKUP_COPY.draft(oneLine(label)); // board ticket 739: a page's title or address, on one line
  const composer = useComposerStore.getState().focusTargets.get(appSessionId);
  if (composer?.attachFiles) {
    const taken = await composer.attachFiles([file], { signal });
    if (signal.aborted) return 'discarded'; // a composer answers false once aborted: it added nothing
    if (taken) {
      composer.insertText(text, { separated: true }); // a space first after a word, never joined to it
      return 'taken';
    }
    if (useComposerStore.getState().focusTargets.get(appSessionId) === composer) return 'refused';
  }
  queueComposerAttachment(appSessionId, { files: [file], text });
  return 'queued';
}

// Tests.
export function resetMarkup(): void {
  unwatch?.();
  unwatch = null;
  uncover?.();
  uncover = null;
  discarded.abort();
  starting = false;
  focusBefore = null;
  useMarkup.setState({ session: null });
}
