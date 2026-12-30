// Drafts (C7 execution document, "Drafts"): the composer's document is written as C4's `Draft` 750 ms after the last
// change and on unmount, the attachment strip riding in the document's attributes (bytes kept up to the draft's budget)
// and the path-backed mention chips listed as `{ path, kind }`; an empty document with no attachments writes `null`. A
// draft is per app session, survives tab switches and reloads, and is cleared by a successful send. The writer is the
// timing only; where it writes (C4's `session.drafts.set`, or C10's intent on an unstarted session) is its caller's.
import type { AppSessionId } from '@shared/graph/ids';
import type { JSONContent } from '@tiptap/core';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import { isRemoteLaneA, remoteMachineName } from '../../lane-a/remote-session';
import { toast } from '../../stores/notices';
import { readerRowsOf } from '../../lane-b/reader-rows';
import { dropRemoteDraftSaves, lineHolds, loadRemoteDraft, resetRemoteDraftSaves, saveRemoteDraft, saveRemoteDraftOnce, tookRemoteDraft, unsavedRemoteDraft, withoutLine } from '../../lane-b/remote-drafts';
import { draftGone } from '../../stores/intents'; // RW6
import { markPersisted } from './attachments';
import type { Unread } from './unread';
import { attachmentsOf, MENTION, type ComposerDoc, type MentionAttrs } from './doc';

export const DRAFT_DELAY_MS = 750;

// As for a clear on the host, a revision names one write, even on two devices in the same millisecond.
// Keep the same name for a retry and for a message that holds these words.
export const draftRevision = (): string => `${new Date().toISOString()}#${crypto.randomUUID()}`;

const nodesOf = (doc: JSONContent): JSONContent[] => (doc.content ?? []).flatMap((paragraph) => paragraph.content ?? []);

export function isEmptyDoc(doc: ComposerDoc): boolean {
  return attachmentsOf(doc).length === 0 && nodesOf(doc).every((node) => node.type === 'hardBreak' || (node.type === 'text' && (node.text ?? '').trim() === ''));
}

/** Whether anything is written in it, whatever is attached. */
export const hasWords = (doc: ComposerDoc): boolean => !isEmptyDoc({ ...doc, attrs: { ...doc.attrs, attachments: [] } });

// UX wave U4a (decision 13): a take-back's stage keeps every attachment's bytes (`whole`); the draft's budget is the
// editor's writer's.
export function draftOf(doc: ComposerDoc, updatedAt: string, options: { whole?: boolean } = {}): Draft | null {
  if (isEmptyDoc(doc)) return null;
  const kept = options.whole ? attachmentsOf(doc) : markPersisted(attachmentsOf(doc)).filter((a) => a.persisted);
  const attachments = nodesOf(doc)
    .filter((node) => node.type === MENTION && (node.attrs as MentionAttrs).kind === 'file')
    .map((node) => ({ path: (node.attrs as MentionAttrs).id, kind: 'file' }));
  return { doc: { ...doc, attrs: { ...doc.attrs, attachments: kept } }, attachments, updatedAt };
}

// W3: a draft written before W3 may carry the composer's retired edit mode (`attrs.editing`); only the attachments
// are the document's own attributes now.
export function docOfDraft(draft: Draft | null): ComposerDoc | null {
  const doc = draft?.doc as JSONContent | undefined;
  if (!doc || typeof doc !== 'object' || doc.type !== 'doc') return null;
  if (doc.attrs === undefined || !('editing' in doc.attrs)) return doc;
  const { editing: _retired, ...attrs } = doc.attrs;
  void _retired;
  return { ...doc, attrs };
}

export interface DraftWriter {
  change(doc: ComposerDoc): void; // schedules a write DRAFT_DELAY_MS after the last change
  flush(): void; // writes a pending change now (unmount)
  cancel(): void; // forgets a pending change (a send cleared the draft)
}

export function createDraftWriter(save: (draft: Draft | null) => void, options: { delayMs?: number; now?: () => string; whole?: (doc: ComposerDoc) => boolean } = {}): DraftWriter {
  const delay = options.delayMs ?? DRAFT_DELAY_MS;
  const now = options.now ?? draftRevision;
  let pending: ComposerDoc | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const write = () => {
    clear();
    if (pending === null) return;
    const doc = pending;
    pending = null;
    save(draftOf(doc, now(), { whole: options.whole?.(doc) ?? false }));
  };
  return {
    change(doc) {
      pending = doc;
      clear();
      timer = setTimeout(write, delay);
    },
    flush: write,
    cancel() {
      clear();
      pending = null;
    },
  };
}

// P5 O7 M2 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Reads"): a draft for a lane B session on another
// machine is kept in this app's memory for its run, never on that machine. `remote` is asked at each load and save, so a
// session's drafts go where its machine is as the stores know it then. P5 O8 M6a (docs/doperpowers/plans/2026-10-28-p5-o8-
// org-interface.md, Interfaces §P): a machine that offers `session.drafts.*` keeps each member's own, so the draft goes
// there (../../lane-b/remote-drafts.ts) and the memory holds only what the machine doesn't: everything, for a machine that
// refuses them (an endpoint older than M6a, ../../lane-b/reader-rows.ts), and a spawn's handed document until the first save.
const remoteDrafts = new Map<AppSessionId, Draft>();
const warned = new Set<AppSessionId>();
/** RW11 H3: what this app's memory has of the session. */
export const rememberedDraft = (appSessionId: AppSessionId): Draft | null => remoteDrafts.get(appSessionId) ?? null;
/** RW6: the draft of that version leaves this app's memory; false: it is not there. */
export function forgetRemembered(appSessionId: AppSessionId, version: string): boolean {
  if (remoteDrafts.get(appSessionId)?.updatedAt !== version) return false;
  return remoteDrafts.delete(appSessionId);
}
export const resetRemoteDrafts = (): void => {
  remoteDrafts.clear();
  writtenIn.clear();
  warned.clear();
  resetRemoteDraftSaves();
}; // for suites
// P5 O7 M4: a session spawned on another machine from a New chat tab takes that tab's document as its draft, whole (its
// attachments go up from the new session's composer, so no byte budget applies to a draft that lives in this memory)
export function rememberRemoteDraft(appSessionId: AppSessionId, doc: ComposerDoc): void {
  remoteDrafts.set(appSessionId, { doc, attachments: [], updatedAt: draftRevision() });
}
export function rememberingRemoteDrafts<P extends { load(): Promise<Draft | null | Unread>; save(draft: Draft | null, replaces?: string | null): Promise<boolean>; took?(loaded: Draft | null): void }>(port: P, appSessionId: AppSessionId, remote: () => boolean, client: MawsBridge): P {
  const remember = (draft: Draft | null) => {
    if (draft !== null && isRemoteLaneA(appSessionId) && !warned.has(appSessionId)) {
      warned.add(appSessionId);
      toast({ level: 'warning', text: `This draft stays in this window only. Update MAWS on ${remoteMachineName(appSessionId)} to keep it if this window closes.`, actions: [], dismissible: true });
    }
    const before = remoteDrafts.get(appSessionId)?.updatedAt;
    if (before !== undefined && before !== draft?.updatedAt) draftGone(client, appSessionId, before); // RW6
    if (draft === null) remoteDrafts.delete(appSessionId);
    else remoteDrafts.set(appSessionId, draft);
  };
  const remembered = () => remoteDrafts.get(appSessionId) ?? null;
  return {
    ...port,
    load: () => {
      if (!remote()) return port.load();
      // the newest save first, wherever it is: one still going to the machine, then the memory
      if (unsavedRemoteDraft(appSessionId) === undefined && (remoteDrafts.has(appSessionId) || readerRowsOf(appSessionId) === 'refused')) return withoutLine(client, appSessionId, remembered());
      return loadRemoteDraft(client, appSessionId, remembered);
    },
    // a handed document (or one of a machine that kept none) started from nothing there
    took: (loaded: Draft | null) => (remote() ? tookRemoteDraft(appSessionId, remoteDrafts.has(appSessionId) ? null : loaded) : port.took?.(loaded)),
    save: async (draft: Draft | null, replaces?: string | null) => {
      if (!remote()) return port.save(draft, replaces);
      if (readerRowsOf(appSessionId) === 'refused') {
        dropRemoteDraftSaves(client, appSessionId); // a save still out, refused later, hands nothing over this one (Task 3's review, H1)
        if (draft === null && lineHolds(appSessionId, remembered())) return true; // RW6: the line's words, not the empty box's
        remember(draft);
        return true;
      }
      remoteDrafts.delete(appSessionId); // a handed document, which this save replaces
      // UX wave U4a (decision 13): a save naming a take-back's settle form goes once, in the session's order, its answer ours
      if (replaces != null) {
        const result = await saveRemoteDraftOnce(client, appSessionId, draft, replaces);
        return !('withheld' in result) && result.ok;
      }
      void saveRemoteDraft(client, appSessionId, draft, remember);
      return true; // taken in hand: the session's saves go one after another, and stand apart from another device's
    },
  };
}

/**
 * RW11 H3: what was written in a session's box as it closed, as text, sent or saved by nobody: its machine may have the draft,
 * and the machine may be gone before the box is back. For this run, until a box has the stored draft again.
 */
const writtenIn = new Map<AppSessionId, string>();
export const writtenHere = (appSessionId: AppSessionId): string | null => writtenIn.get(appSessionId) ?? null;
export function leaveWritten(appSessionId: AppSessionId, text: string | null): void {
  if (text === null || text.trim() === '') writtenIn.delete(appSessionId);
  else writtenIn.set(appSessionId, text);
}

// Close guards read the editor before persistence catches up. Until it loads or changes, use the stored draft.
interface LiveDraft { read(): ComposerDoc | undefined }
const liveDrafts = new Map<AppSessionId, LiveDraft>();
export const liveDraftDoc = (id: AppSessionId): ComposerDoc | undefined => liveDrafts.get(id)?.read();
export function registerLiveDraft(id: AppSessionId, read: () => ComposerDoc | undefined): () => void {
  const live: LiveDraft = { read };
  liveDrafts.set(id, live);
  return () => { if (liveDrafts.get(id) === live) liveDrafts.delete(id); };
}
