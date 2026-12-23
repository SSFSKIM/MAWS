// A message's notice (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS6 and acceptance 4): a text is
// a notice only where its Markdown, read as the transcript draws it, holds bold italics, and its line is the sentence
// that holds the first of them.
import { describe, expect, it } from 'vitest';
import { messageNotice, NOTICE_NEST_MAX } from './notice';

const line = (text: string) => messageNotice(text)?.line ?? null;

describe('which texts are a notice', () => {
  it('an emphasis inside a longer strong run is one', () => {
    expect(line('**Before *the ask* after.**')).toBe('Before the ask after.');
  });

  it('a strong run inside a longer emphasis is one', () => {
    expect(line('*Before **the ask** after.*')).toBe('Before the ask after.');
  });

  it('a tag is text, so the line after a line of only <div> is still read', () => {
    expect(line('<div>\n***x***')).toBe('<div> x');
  });

  it.each([
    ['a code span', 'Run `***x***` now.'],
    ['a critical opening', '⚠ Critical: the deploy is broken. **Stop** and *look*.'],
  ])('%s is none', (_name, text) => {
    expect(messageNotice(text)).toBeNull();
  });
});

describe('its line', () => {
  it('is the sentence that holds the bold italics', () => {
    expect(line('Tests pass. ***Can I push to main?*** The diff is small.')).toBe('Can I push to main?');
  });

  it("is a list item's own sentence", () => {
    expect(line('Done:\n\n- The tests pass.\n- Please ***review the diff*** now. It is short.\n- Nothing else.')).toBe('Please review the diff now.');
  });

  it('flattens a block: code spans, an image by its alt, a hard break as a space, white space as one space', () => {
    expect(line('Run `pnpm test`  then\\\n![the chart](c.png) and ***tell me***.')).toBe('Run pnpm test then the chart and tell me.');
  });

  it('is never cut through a surrogate pair', () => {
    const long = `***${'a'.repeat(239)}😀b***`;
    expect(line(long)).toBe('a'.repeat(239));
  });
});

describe('a deeply nested text', () => {
  it('notifies beside a divider of three hundred stars or underscores', () => {
    expect(line(`Above.\n\n${'*'.repeat(300)}\n\nTests pass. ***Can I push?***`)).toBe('Can I push?');
    expect(line(`${'_'.repeat(300)}\n***Can I push?***`)).toBe('Can I push?');
    expect(line(`> ${'* '.repeat(300)}\n\n***Can I push?***`)).toBe('Can I push?');
  });
});

describe('a text nested past the cap', () => {
  // The parser's time grows faster than its input with nesting (10,000 nested list items took 16 s): such a text is
  // not parsed, and gives no notice.
  it('10,000 list markers answer none, quickly', () => {
    const started = performance.now();
    expect(messageNotice(`${'- '.repeat(10_000)}***x***`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(200);
  });

  it(`is past it at ${NOTICE_NEST_MAX + 1}, by markers on a line or by a run`, () => {
    expect(messageNotice(`${'>'.repeat(NOTICE_NEST_MAX + 1)} ***x***`)).toBeNull();
    expect(messageNotice(`${'- '.repeat(NOTICE_NEST_MAX + 1)}***x***`)).toBeNull();
    expect(messageNotice(`${'  '.repeat(NOTICE_NEST_MAX + 1)}- ***x***`)).toBeNull();
    expect(messageNotice(`***x*** then ${'*'.repeat(NOTICE_NEST_MAX + 1)}y`)).toBeNull();
  });

  it('measures every line, whichever of the three line endings ends it', () => {
    for (const end of ['\r', '\r\n', '\n']) {
      expect(messageNotice(`Above.${end}${end}${'- '.repeat(NOTICE_NEST_MAX + 1)}***x***`)).toBeNull();
      expect(messageNotice(`Above.${end}${'>'.repeat(NOTICE_NEST_MAX + 1)} ***x***`)).toBeNull();
      expect(messageNotice(`${'*'.repeat(300)}${end}***Still read?***`)).toEqual({ line: 'Still read?' });
    }
  });
});
