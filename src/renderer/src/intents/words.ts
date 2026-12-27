// RW6: what a message's record keeps of its words (`doc`, opaque to main): enough to put them back into a box, and to
// send them again exactly as they were pressed.
import type { SendContent } from '@shared/engine/session-state-store';
import type { ContentBlock } from '@shared/graph/events';
import type { Intent } from '@shared/ipc/schema/intent';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import type { ComposerDoc } from '../composer/editor/doc';
import { serializeDraft } from '../composer/editor/serialize';
import { conversationOf, runsWhere } from '../sessions/runs-where';
import { CONSENT } from '../transcript/model/copy';
import { entryDisplay, entryDoc } from '../composer/queue/entry-text';
import { grantOf } from '../composer/queue/stack';
import type { HumanPromptOptions } from '../composer/submit/send-human-prompt';
import { boxWords, type BoxDoc } from './box-words';

/** How a message from outside a box was sent, less what only its caller holds. */
export type SentOptions = Omit<HumanPromptOptions, 'press' | 'current' | 'precheck' | 'uploads'>;
/** A composer's document; or content some other place sent, sent again as it was. */
export type IntentDoc = BoxDoc | { from: 'content'; content: SendContent; options: SentOptions };
export interface IntentWords {
  text: string;
  doc: IntentDoc;
}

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

/**
 * The record's words, or null when nobody holds them any more. One begun with its text alone is a reply typed in a
 * notification (src/main/attention/actions.ts): it goes again as it went there, sent and never steered in.
 */
export function wordsIn({ text, doc }: Pick<Intent, 'text' | 'doc'>): IntentDoc | null {
  if (text === null) return null;
  return doc == null ? { from: 'content', content: neutraliseGrant(text), options: { origin: 'reply', when: 'after' } } : (doc as IntentDoc);
}

/** What a plain field held as it sent these words; null for anything else (files, one of MAWS's forms, a grant, a box's own document), which only a box can take back. */
export function plainText(words: IntentDoc): string | null {
  if (words.from === 'box' || typeof words.content !== 'string' || grantOf(words.content) !== null) return null;
  const squeezed = (text: string) => text.replace(/\s+/g, ' ').trim();
  return squeezed(entryDisplay(words.content)) === squeezed(words.content) ? words.content.trim() : null;
}

/** Whether what the queue submits is this message: main names its row only once it has landed. A file that went up first is named in its text. */
export function sentAs(intent: Pick<Intent, 'to' | 'text' | 'doc'>, content: SendContent): boolean {
  const words = wordsIn(intent);
  if (words === null) return false;
  const to = intent.to as AppSessionId;
  const sent = words.from === 'content' ? words.content : serializeDraft(words.doc, { sessionId: conversationOf(to), cwd: runsWhere(to), literal: true }).content;
  const textIn = (one: SendContent) => messageText(one as string | ContentBlock[]).trim();
  const mine = textIn(sent);
  return mine === '' ? typeof content !== 'string' : textIn(content).startsWith(mine);
}

/** What is left of them once their files are in the session: a box's document as it was, less its files; else the text alone. */
export function lessFiles(words: IntentDoc, text: string): IntentWords {
  if (words.from === 'box') return boxWords({ ...words.doc, attrs: { ...words.doc.attrs, attachments: [] } });
  const { display: _display, attachmentNames: _names, ...options } = words.options; // they name the files too
  void [_display, _names];
  return contentWords(text, options);
}

/** The words as a box takes them. */
export const boxDocOf = (words: IntentDoc): ComposerDoc => (words.from === 'box' ? words.doc : entryDoc(words.content as string | readonly ContentBlock[]));
