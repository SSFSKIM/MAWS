// RW6: what a message's record keeps of its words (`doc`, opaque to main): enough to put them back into a box, and to
// send them again exactly as they were pressed.
import type { SendContent } from '@shared/engine/session-state-store';
import type { ContentBlock } from '@shared/graph/events';
import type { Intent } from '@shared/ipc/schema/intent';
import { attachmentsOf, type ComposerDoc } from '../composer/editor/doc';
import { CONSENT } from '../transcript/model/copy';
import { entryDisplay, entryDoc } from '../composer/queue/entry-text';
import { grantOf } from '../composer/queue/stack';
import type { HumanPromptOptions } from '../composer/submit/send-human-prompt';

/** How a message from outside a box was sent, less what only its caller holds. */
export type SentOptions = Omit<HumanPromptOptions, 'press' | 'current' | 'precheck' | 'uploads'>;
/** A composer's document, sent again from its text and files; or content some other place sent, sent again as it was. */
export type IntentDoc = { from: 'box'; doc: ComposerDoc; when?: 'after' } | { from: 'content'; content: SendContent; options: SentOptions };
export interface IntentWords {
  text: string;
  doc: IntentDoc;
}

export const boxWords = (doc: ComposerDoc, display: string, when?: 'after'): IntentWords => ({
  text: display.trim() || attachmentsOf(doc).map((a) => a.name).join(', '),
  doc: { from: 'box', doc, ...(when !== undefined && { when }) },
});

export function contentWords(content: SendContent, options: HumanPromptOptions): IntentWords {
  const { origin, display, pastedContents, requireEmptyMessage, attachmentNames, when, acquire } = options;
  const kept: SentOptions = {
    origin,
    ...(display !== undefined && { display }),
    ...(pastedContents !== undefined && { pastedContents }),
    ...(requireEmptyMessage && { requireEmptyMessage }),
    ...(attachmentNames !== undefined && { attachmentNames }),
    ...(when !== undefined && { when }),
    ...(acquire !== undefined && { acquire }),
  };
  const grant = grantOf(content); // UX wave U1c: a grant reads as the row it becomes
  return { text: grant !== null ? `${CONSENT.approved} ${grant.subject}` : (display ?? entryDisplay(content as string | readonly ContentBlock[])), doc: { from: 'content', content, options: kept } };
}

/** The record's words, or null when nobody holds them any more. One begun with its text alone (a reply typed in a notification) goes as that text. */
export function wordsIn({ text, doc }: Pick<Intent, 'text' | 'doc'>): IntentDoc | null {
  if (text === null) return null;
  return doc == null ? { from: 'content', content: text, options: { origin: 'reply' } } : (doc as IntentDoc);
}

/** The words as a box takes them. */
export const boxDocOf = (words: IntentDoc): ComposerDoc => (words.from === 'box' ? words.doc : entryDoc(words.content as string | readonly ContentBlock[]));
