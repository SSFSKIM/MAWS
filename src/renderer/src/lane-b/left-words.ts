// RW11 H3: what a person wrote for a session on another machine and never sent, as text, while it is in this window alone:
// in its box, a draft its machine hasn't, or a message that didn't go, or that nobody can say arrived. Once the machine is none of theirs, the session's
// tab stays for it and says it (../session/SessionPane.tsx), and nothing sends or saves it.
import type { AppSessionId } from '@shared/graph/ids';
import type { Draft } from '@shared/ipc/schema/session';
import { unknownWords } from '@shared/intent/words';
import { docOfDraft, hasWords, liveDraftDoc, rememberedDraft, writtenHere } from '../composer/editor/drafts';
import type { ComposerDoc } from '../composer/editor/doc';
import { wordsWaiting } from '../composer/editor/late-draft';
import { plainTextOf } from '../composer/editor/serialize';
import { useIntents } from '../stores/intents';
import { unsavedRemoteDraft } from './remote-drafts';

export const NOT_SENT_HERE = 'You wrote this and didn’t send it';
/** `said`: what the pane says of the words. */
export type LeftWords = { said: string; text: string };

export function wordsLeftHere(appSessionId: AppSessionId, intents = useIntents.getState().intents): LeftWords[] {
  const words: LeftWords[] = [];
  const messages = [...intents.values()].filter(({ kind, to }) => kind === 'message' && to === appSessionId);
  for (const { stands, text, why, machine, hidden } of messages) {
    if (text === null || hidden) continue;
    if (stands === 'unknown' || stands === 'out') words.push({ said: (stands === 'unknown' ? why : null) ?? unknownWords(machine), text });
    else if (stands === 'not-sent') words.push({ said: NOT_SENT_HERE, text });
  }
  // a draft that is a message's own words is said by its line, or the person let it go
  const said = (draft: Draft) => messages.some((m) => m.draft === draft.updatedAt && (m.hidden || m.text !== null || m.stands === 'landed'));
  const own = (draft: Draft | null) => (draft === null || said(draft) ? null : textOf(docOfDraft(draft)));
  // What a box left stands until one has the stored draft again: beside a box open, what that one has yet to read.
  const box = liveDraftDoc(appSessionId);
  const unsaved = unsavedRemoteDraft(appSessionId);
  const before = box !== undefined ? writtenHere(appSessionId) : unsaved !== undefined ? own(unsaved) : (writtenHere(appSessionId) ?? own(rememberedDraft(appSessionId)));
  const since = (box !== undefined ? [box] : wordsWaiting(appSessionId)).map(textOf).filter((part) => !messages.some((m) => m.stands === 'out' && m.text === part?.trim())); // a box still open under a message on its way
  const text = [before, ...since].filter((part) => part !== null).join('\n');
  return text === '' ? words : [...words, { said: NOT_SENT_HERE, text }];
}
const textOf = (doc: ComposerDoc | null): string | null => (doc !== null && hasWords(doc) ? plainTextOf(doc) : null);

/** The same for a pane, none for no session. As the pane's box goes, it is read from the box itself; then from what the box left. */
export function useWordsLeftHere(appSessionId: AppSessionId | null): LeftWords[] {
  const intents = useIntents((s) => s.intents);
  return appSessionId === null ? [] : wordsLeftHere(appSessionId, intents);
}
