// RW6: a composer document as what a message's record keeps of it. Apart from ./words.ts, since a session's drafts
// (../lane-b/remote-drafts.ts) make it too, which a test runs without a page.
import { attachmentsOf, MENTION, PASTED, type ComposerDoc, type MentionAttrs, type PastedAttrs } from '../composer/editor/doc';
import { mentionText } from '../composer/editor/mention-text';

/** A composer's document, sent again from its text and files. */
export interface BoxDoc {
  from: 'box';
  doc: ComposerDoc;
  when?: 'after';
}

const textOf = (node: ComposerDoc): string => {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === MENTION) return mentionText(node.attrs as MentionAttrs);
  if (node.type === PASTED) return (node.attrs as PastedAttrs).text ?? '';
  return (node.content ?? []).map((part) => textOf(part as ComposerDoc)).join(node.type === 'doc' ? '\n' : '');
};
/** `display`: the words as the box showed them as it was sent; else as the document has them. */
export const boxWords = (doc: ComposerDoc, display = textOf(doc), when?: 'after'): { text: string; doc: BoxDoc } => ({
  text: display.trim() || attachmentsOf(doc).map((a) => a.name).join(', '),
  doc: { from: 'box', doc, ...(when !== undefined && { when }) },
});
