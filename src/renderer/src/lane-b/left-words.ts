// RW11 H3: what a person wrote for a session on another machine and never sent, as text, while it is in this window alone:
// in its box, a draft its machine hasn't, or a message that didn't go. Once the machine is none of theirs, the session's
// tab stays for it and says it (../session/SessionPane.tsx), and nothing sends or saves it.
import type { AppSessionId } from '@shared/graph/ids';
import { docOfDraft, hasWords, liveDraftDoc, rememberedDraft } from '../composer/editor/drafts';
import { plainTextOf } from '../composer/editor/serialize';
import { useIntents } from '../stores/intents';
import { unsavedRemoteDraft } from './remote-drafts';

export function wordsLeftHere(appSessionId: AppSessionId, intents = useIntents.getState().intents): string | null {
  const doc = liveDraftDoc(appSessionId) ?? docOfDraft(unsavedRemoteDraft(appSessionId) ?? rememberedDraft(appSessionId));
  const unsent = [...intents.values()].flatMap(({ kind, to, stands, text }) => (kind === 'message' && to === appSessionId && stands === 'not-sent' && text !== null ? [text] : []));
  const words = [...unsent, ...(doc !== null && hasWords(doc) ? [plainTextOf(doc)] : [])];
  return words.length === 0 ? null : words.join('\n\n');
}

/** The same for a pane, null for no session. As the pane's box goes, it is read from the box itself; then from what the box put away. */
export function useWordsLeftHere(appSessionId: AppSessionId | null): string | null {
  const intents = useIntents((s) => s.intents);
  return appSessionId === null ? null : wordsLeftHere(appSessionId, intents);
}
