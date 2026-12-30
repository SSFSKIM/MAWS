// RW11 H3: what a person wrote for a session on another machine and never sent, as text, while it is in this window alone:
// in its box, a draft its machine hasn't, or a message that didn't go, or that nobody can say arrived. Once the machine is none of theirs, the session's
// tab stays for it and says it (../session/SessionPane.tsx), and nothing sends or saves it.
import type { AppSessionId } from '@shared/graph/ids';
import { unknownWords } from '@shared/intent/words';
import { docOfDraft, hasWords, liveDraftDoc, rememberedDraft, writtenHere } from '../composer/editor/drafts';
import type { ComposerDoc } from '../composer/editor/doc';
import { plainTextOf } from '../composer/editor/serialize';
import { useIntents } from '../stores/intents';
import { unsavedRemoteDraft } from './remote-drafts';

export const NOT_SENT_HERE = 'You wrote this and didn’t send it';
/** `said`: what the pane says of the words. */
export type LeftWords = { said: string; text: string };

export function wordsLeftHere(appSessionId: AppSessionId, intents = useIntents.getState().intents): LeftWords[] {
  const words: LeftWords[] = [];
  for (const { kind, to, stands, text, why, machine, hidden } of intents.values()) {
    if (kind !== 'message' || to !== appSessionId || text === null || hidden) continue;
    if (stands === 'unknown') words.push({ said: why ?? unknownWords(machine), text });
    else if (stands === 'not-sent') words.push({ said: NOT_SENT_HERE, text });
  }
  const doc = liveDraftDoc(appSessionId);
  const draft = doc === undefined ? (writtenHere(appSessionId) ?? textOf(docOfDraft(unsavedRemoteDraft(appSessionId) ?? rememberedDraft(appSessionId)))) : textOf(doc);
  return draft === null ? words : [...words, { said: NOT_SENT_HERE, text: draft }];
}
const textOf = (doc: ComposerDoc | null): string | null => (doc !== null && hasWords(doc) ? plainTextOf(doc) : null);

/** The same for a pane, none for no session. As the pane's box goes, it is read from the box itself; then from what the box left. */
export function useWordsLeftHere(appSessionId: AppSessionId | null): LeftWords[] {
  const intents = useIntents((s) => s.intents);
  return appSessionId === null ? [] : wordsLeftHere(appSessionId, intents);
}
