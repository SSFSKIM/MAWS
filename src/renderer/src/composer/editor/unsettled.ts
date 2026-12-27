// RW6: the messages to a session on another machine that main is still asking that machine about. The box has its words
// back meanwhile, and Send is closed for those words alone, saying why: a second copy could be a second message. Once
// one is known to have gone, its words leave the box, if they still stand as they went, or the draft the next box of the
// session loads. The session's, not a box's: a tab closed and opened again finds them. The page's: a reload loses them,
// the words then standing in the draft with nothing said of them.
import type { AppSessionId } from '@shared/graph/ids';
import { useRemoteLaneB, type UnsettledSend } from '../../lane-b/remote-session';
import { attachmentsOf, type ComposerDoc } from './doc';

/** Whether `now` still is the message `sent` was: its words, and no attachment it had not. */
export function sameWords(sent: ComposerDoc, now: ComposerDoc): boolean {
  if (JSON.stringify(sent.content ?? []) !== JSON.stringify(now.content ?? [])) return false;
  const went = new Set(attachmentsOf(sent).map((a) => a.id));
  return attachmentsOf(now).every((a) => went.has(a.id));
}

/** Whether `now` is all of `sent`: its words and every attachment, so sending the box again sends the same message. */
export const sameMessage = (sent: ComposerDoc, now: ComposerDoc): boolean => sameWords(sent, now) && attachmentsOf(now).length === attachmentsOf(sent).length;

const NONE: readonly UnsettledSend[] = [];
export const useUnsettled = (appSessionId: AppSessionId): readonly UnsettledSend[] => useRemoteLaneB((s) => s.unsettled.get(appSessionId) ?? NONE);
const find = (sends: readonly UnsettledSend[] | undefined, doc: ComposerDoc): UnsettledSend | null => sends?.find((send) => sameWords(send.doc, doc)) ?? null;
/** Why the words in the box may not go now (main's words for the check), or null. */
export const checkingIn = (sends: readonly UnsettledSend[], doc: ComposerDoc): string | null => find(sends, doc)?.words ?? null;
export const isUnsettled = (appSessionId: AppSessionId, doc: ComposerDoc): boolean => find(useRemoteLaneB.getState().unsettled.get(appSessionId), doc) !== null;

/** The message `doc` is being asked about; the returned function ends it (once): whether it went. */
export function beginUnsettled(appSessionId: AppSessionId, doc: ComposerDoc, words: string): (went: boolean) => void {
  const send: UnsettledSend = { doc, words };
  const change = (next: (sends: readonly UnsettledSend[]) => readonly UnsettledSend[]) =>
    useRemoteLaneB.setState((s) => ({ unsettled: new Map(s.unsettled).set(appSessionId, next(s.unsettled.get(appSessionId) ?? [])) }));
  change((sends) => [...sends, send]);
  let ended = false;
  return (went) => {
    if (ended) return;
    ended = true;
    change((sends) => sends.filter((one) => one !== send));
    if (went) landed(appSessionId, doc);
  };
}

type Box = (doc: ComposerDoc) => boolean;
const boxes = new Map<AppSessionId, Set<Box>>();
const unread = new Map<AppSessionId, ComposerDoc[]>(); // the messages that went while no box could say whether it held them

function landed(appSessionId: AppSessionId, doc: ComposerDoc): void {
  let judged = false;
  for (const box of boxes.get(appSessionId) ?? []) judged = box(doc) || judged;
  if (!judged) unread.set(appSessionId, [...(unread.get(appSessionId) ?? []), doc]);
}

/** An open box hears each message known to have gone late, and answers whether it could look: false keeps it for `tookLate`. */
export function hearLate(appSessionId: AppSessionId, box: Box): () => void {
  const open = boxes.get(appSessionId) ?? new Set();
  boxes.set(appSessionId, open.add(box));
  return () => void open.delete(box);
}

/** Whether `doc`, which a box now holds or was about to take in, is a message that went late meanwhile; asked once. */
export function tookLate(appSessionId: AppSessionId, doc: ComposerDoc | null): boolean {
  const went = unread.get(appSessionId) ?? [];
  unread.delete(appSessionId);
  return doc !== null && went.some((sent) => sameWords(sent, doc));
}

/** A page reload (tests). */
export const forgetLate = (): void => unread.clear();
