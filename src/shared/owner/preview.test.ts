// The one compact-summary preview (E11 F2b, plan 2.6): owner-aware, chosen before truncation.
import { describe, expect, it } from 'vitest';
import { markFreeText, messageLine, previewLine } from './preview';

describe('previewLine', () => {
  it('a plain answer is its first non-blank line, ANSI stripped and trimmed, capped', () => {
    expect(previewLine('\n\n  Done: the tests pass.\nMore detail', 160)).toBe('Done: the tests pass.');
    expect(previewLine('\u001b[1;36mColoured\u001b[0m line', 160)).toBe('Coloured line');
    expect(previewLine('x'.repeat(300), 160)).toBe('x'.repeat(160));
    expect(previewLine('   \n  ', 160)).toBeNull();
  });

  it('prefers the question, then the essential text, then the to-human text, then the plain line', () => {
    const essential = 'Some preamble\n<to-human>\nReport body.\n<essential>Decisive: ship it.</essential>\n</to-human>';
    expect(previewLine(essential, 160)).toBe('Decisive: ship it.');
    const question = `${essential}\n<need-input>Which branch should I use?\n<choice recommended>main</choice>\n<choice>dev</choice></need-input>`;
    expect(previewLine(question, 160)).toBe('Which branch should I use?');
    expect(previewLine('Intro\n<to-human>Report body.</to-human>', 160)).toBe('Report body.');
    expect(previewLine('Intro\n<message>\nReport body.\n</message>', 160)).toBe('Report body.');
    expect(previewLine('<insight>Just a note</insight>\nPlain words', 160)).toBe('Plain words');
  });

  it('a mark cut off by an older 200-character cap leaves no tag in the preview', () => {
    expect(previewLine('<to-human>\n<essential>Decisive: the cache is stale', 160)).toBe('Decisive: the cache is stale');
    expect(previewLine('<to-human>', 160)).toBeNull();
  });

  it('grammar 2: never picks a mark quoted in code, and keeps the quoted tags as written', () => {
    expect(previewLine('The form is `<need-input>Which?</need-input>`.\n<to-human>Done.</to-human>', 160)).toBe('Done.');
    expect(previewLine('```\n<need-input>Quoted?</need-input>\n```\nPlain words', 160)).toBe('```');
    expect(previewLine('Use `<to-human>` to mark a message.', 160)).toBe('Use `<to-human>` to mark a message.');
  });
});

// P4-R7: a message tool's text is a to-human message already, so its preview is its first line, not a choice among
// marks: the same words a `<message>` span around it would preview as.
describe('messageLine', () => {
  it('reads as the same words in a span preview: the owner’s tags dropped, so a tag alone on the first line is skipped', () => {
    const body = 'The migration ran; three tables changed.';
    expect(messageLine(`<to-human>\n${body}\n</to-human>`, 160)).toBe(body);
    expect(messageLine(body, 160)).toBe(previewLine(`<message>${body}</message>`, 160));
    // a mark inside the message is not chosen over its first line, as `previewLine` would choose an essential
    expect(messageLine('Done.\n<essential>Mind the cache.</essential>', 160)).toBe('Done.');
    expect(messageLine('<essential>Mind the cache.</essential> Then deploy.', 160)).toBe('Mind the cache. Then deploy.');
  });
});

// P2-F (the owner's ruling at P2-F's sitting, A5.3): a side thread's finished summary in its parent's transcript showed
// the literal tags; the card reads the marks, the row shows the words.
describe('markFreeText', () => {
  it('drops every mark kind’s tags and keeps their words where they stood, a question’s choices after its words', () => {
    const report = [
      'Done with the pass.',
      '<to-human>',
      'The report body.',
      '<essential>Decisive: ship it.</essential>',
      '</to-human>',
      '<need-input>Which branch?',
      '<choice recommended>main</choice>',
      '<choice>dev</choice></need-input>',
      '<insight>A note.</insight>',
    ].join('\n');
    expect(markFreeText(report)).toBe('Done with the pass.\nThe report body.\nDecisive: ship it.\nWhich branch?\nmain · dev\nA note.');
    expect(markFreeText('<need-input><choice recommended>Alpha</choice><choice>Beta</choice></need-input>')).toBe('Alpha · Beta');
  });

  it('keeps a mark glued to its neighbours apart from them, and plain text as written', () => {
    expect(markFreeText('Intro<essential>Key</essential>Outro')).toBe('Intro\nKey\nOutro');
    expect(markFreeText('Plain words, `code` and <div> stay.')).toBe('Plain words, `code` and <div> stay.');
  });
});
