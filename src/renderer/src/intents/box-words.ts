// RW6: a composer document as what a message's record keeps of it. Apart from ./words.ts, since a session's drafts
// (../lane-b/remote-drafts.ts) make it too, which a test runs without a page.
import { attachmentsOf, type ComposerDoc } from '../composer/editor/doc';

/** A composer's document, sent again from its text and files. */
export interface BoxDoc {
  from: 'box';
  doc: ComposerDoc;
  when?: 'after';
}

export const boxWords = (doc: ComposerDoc, display: string, when?: 'after'): { text: string; doc: BoxDoc } => ({
  text: display.trim() || attachmentsOf(doc).map((a) => a.name).join(', '),
  doc: { from: 'box', doc, ...(when !== undefined && { when }) },
});
