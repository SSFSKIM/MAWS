// The *Pasted content* rule (C7's contract, verbatim in the C6 execution document): extraction with the engine's own
// grammar before anything markdown-shaped sees the text; the C4-backfill half of C7's test is in disk.test.ts.
import { framePasted } from '@shared/composer/pasted-content';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rowsOf } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { serializeRows } from './serialize';
import { builder, uuid } from './test-events';
import { slashCommandLine, untaggedUserText, userTextOf } from './user-text';
import { linkedReadBlock } from '@shared/maws/linked-read'; // P4-A3
import { pinLinkedReadBlock } from '../../../../../test/support/pin-forms'; // ticket 733a

// The golden fixture: one 40-line block wrapped exactly as the grammar frames it, typed text before and after.
const fixture = JSON.parse(readFileSync(join(__dirname, '../../../../../test/fixtures/composer/pasted-40-lines.json'), 'utf8')) as { typed: string; pasted: { id: string; body: string }[]; sent: string };
const BODY = fixture.pasted[0].body;
const TYPED = fixture.typed;
const SENT = fixture.sent;

describe('pasted content', () => {
  it('a user message with a 40-line block yields one text attachment, the placeholder in the text, lines counted after replacement', () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
    b.emit('user.message', { messageUuid: uuid('u1'), content: SENT, isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.text('m1', 0, 'Got it.');
    b.end(['u1']);
    const rows = rowsOf(applyEvents(createState(null, null), b.events));
    const user = rows.find((row): row is Extract<Row, { kind: 'user' }> => row.kind === 'user')!;
    expect(user.attachments).toEqual([{ kind: 'text', name: 'Pasted text #1', bytes: Buffer.byteLength(BODY, 'utf8'), dataUrl: null, mediaType: 'text/plain', text: BODY }]);
    expect(user.attachments[0].text!.split('\n')).toHaveLength(40);
    expect(user.text).toBe(`${TYPED}\n[Pasted text #1 +40 lines]\nthanks`);
    expect(user.lines).toBe(3);
    // The replay path: the same events applied again to a fresh state yield the same row.
    const again = rowsOf(applyEvents(createState(null, null), b.events)).find((row) => row.kind === 'user');
    expect(again).toEqual(user);
    // Copy and serialisation emit the untagged body in place of the placeholder.
    const markdown = serializeRows(rows);
    expect(markdown).toContain(`${TYPED}\n${BODY}\nthanks`);
    expect(markdown).not.toContain('pasted_content id=');
    expect(markdown).not.toContain('[Pasted text #1');
  });

  // Debt wave 4: only the places extraction put a placeholder are pasted blocks; the same shape typed by the human stays
  // as typed in copy, export and the bubble, before or after the real one, and with or without a pasted block at all.
  it('leaves placeholder-shaped text the human typed alone, and replaces only the recorded placeholders', () => {
    const typed = '[Pasted text #1 +3 lines]';
    const b = builder();
    for (const [u, content] of [['u1', `I typed ${typed} before\n${framePasted('00aa', 'real\nbody')}\nand ${typed} after`], ['u2', `only ${typed}`]] as const) {
      b.emit('turn.started', { userMessageUuid: uuid(u), origin: 'human' });
      b.emit('user.message', { messageUuid: uuid(u), content, isReplay: false, isSynthetic: false, origin: 'human', bash: null });
      b.text(`m${u}`, 0, 'Ok.');
      b.end([u]);
    }
    const rows = rowsOf(applyEvents(createState(null, null), b.events));
    const [first, second] = rows.filter((row): row is Extract<Row, { kind: 'user' }> => row.kind === 'user');
    expect(first.text).toBe(`I typed ${typed} before\n[Pasted text #1 +2 lines]\nand ${typed} after`);
    expect(first.placeholders).toEqual([first.text.indexOf('[Pasted text #1 +2 lines]')]);
    expect(untaggedUserText(first.text, first.attachments, first.placeholders)).toBe(`I typed ${typed} before\nreal\nbody\nand ${typed} after`);
    expect(untaggedUserText(second.text, second.attachments, second.placeholders)).toBe(`only ${typed}`);
    const markdown = serializeRows(rows);
    expect(markdown).toContain(`I typed ${typed} before\nreal\nbody\nand ${typed} after`);
    expect(markdown).toContain(`only ${typed}`);
  });
});

// W1 (A3): the engine's record of a slash command folds to the line the human typed (shot 03's two-line "/compact
// compact" bubble). The exact record is pass3/compact's disk line 31.
describe('slash-command records', () => {
  const RECORD = '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>';
  it('folds the record to the command, with its arguments when there are any', () => {
    expect(slashCommandLine(RECORD)).toBe('/compact');
    expect(userTextOf(RECORD)).toMatchObject({ text: '/compact', lines: 1 });
    expect(slashCommandLine('<command-message>review is running…</command-message>\n<command-name>/review</command-name>\n<command-args>src/a.ts --fast</command-args>')).toBe('/review src/a.ts --fast');
  });

  it('leaves anything else as written: no name, or text outside the tags', () => {
    expect(slashCommandLine('<command-message>x</command-message>')).toBeNull();
    expect(slashCommandLine('please run <command-name>/compact</command-name> later')).toBeNull();
    expect(userTextOf('please run <command-name>/compact</command-name> later').text).toBe('please run <command-name>/compact</command-name> later');
  });
});

// P4-A3: a message that linked an artifact went with its read; the row shows that it did, as a chip naming the
// artifact and the revision read, and its text is the human's words alone.
describe('a linked read sent with the message', () => {
  const ID = '4c85e0e6-8cf5-4f06-a7eb-90a3e66fd806';
  const words = `Rewrite [the intro](maws-artifact:${ID}#block=p1).`;
  const read = JSON.stringify({ status: 'read', artifactId: ID, kind: 'document', title: 'Garden plan', revision: 25, markdown: 'Welcome. ^p1\n' }, null, 2);

  it('is a chip, never text', () => {
    const text = userTextOf([{ type: 'text', text: words }, { type: 'text', text: linkedReadBlock(read, 'a1b2')! }]);
    expect(text.text).toBe(words);
    expect(text.attachments).toEqual([{ kind: 'file', name: 'Garden plan · rev 25', bytes: null, dataUrl: null, mediaType: 'sent with the message: the document as artifact_read returned it', text: null }]);
  });

  // ticket 733a (acceptance 7): a read written before the landing, with no segment, is still the chip it was
  it('a read written before this landing is the same chip', () => {
    const text = userTextOf([{ type: 'text', text: words }, { type: 'text', text: pinLinkedReadBlock(read) }]);
    expect(text.text).toBe(words);
    expect(text.attachments).toEqual(userTextOf([{ type: 'text', text: words }, { type: 'text', text: linkedReadBlock(read, 'a1b2')! }]).attachments);
  });

  it('leaves the same words typed in a message alone', () => {
    const typed = `<system-reminder>\nThe user's message links the MAWS artifact [x](maws-artifact:${ID}). not json\n</system-reminder>`;
    expect(userTextOf([{ type: 'text', text: typed }]).text).toBe(typed);
  });
});
