// A message's notice (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS6 and acceptance 4): a text is
// a notice only where its Markdown, read as the transcript draws it, holds bold italics, and its line is the sentence
// that holds the first of them.
import { describe, expect, it } from 'vitest';
import { cutUnits, messageNotice, NOTICE_NEST_MAX } from './notice';

const line = (text: string) => messageNotice(text)?.line ?? null;

describe('which texts are a notice', () => {
  it.each(['***x***', '___x___', '**_x_**', '_**x**_', '*__x__*', '__*x*__'])('%s is one', (text) => {
    expect(messageNotice(text)).toEqual({ line: 'x' });
  });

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
    ['bold alone', '**x**'],
    ['italics alone', '*x*'],
    ['a code span', 'Run `***x***` now.'],
    ['a fenced block', '```\n***x***\n```'],
    ['an indented block', 'Look:\n\n    ***x***'],
    ['a line of only stars', 'Above.\n\n***\n\nBelow.'],
    ['escaped stars', '\\*\\*\\*x\\*\\*\\*'],
    ['HTML tags', '<b><i>x</i></b>'],
    ['a critical opening', '⚠ Critical: the deploy is broken. **Stop** and *look*.'],
    ['white space alone inside the marks', '**_&#32;_**'],
    ['an empty text', ''],
  ])('%s is none', (_name, text) => {
    expect(messageNotice(text)).toBeNull();
  });
});

describe('its line', () => {
  it('is the sentence that holds the bold italics', () => {
    expect(line('Tests pass. ***Can I push to main?*** The diff is small.')).toBe('Can I push to main?');
  });

  it('is the whole sentence where the phrase is inside one', () => {
    expect(line('I would like to ***merge the branch today*** if you agree.')).toBe('I would like to merge the branch today if you agree.');
  });

  it("is a list item's own sentence", () => {
    expect(line('Done:\n\n- The tests pass.\n- Please ***review the diff*** now. It is short.\n- Nothing else.')).toBe('Please review the diff now.');
  });

  it("is a nested list item's own sentence", () => {
    expect(line('- One.\n  - Two ***three*** four. Five.\n- Six.')).toBe('Two three four.');
  });

  it("is a heading's", () => {
    expect(line('# Release ***blocked*** today\n\nMore below.')).toBe('Release blocked today');
  });

  it("is a block quote's sentence", () => {
    expect(line('> Quoted. ***Answer me?*** More.')).toBe('Answer me?');
  });

  it('is the whole block where no sentence ends', () => {
    expect(line('please ***look at this***')).toBe('please look at this');
  });

  it('is of the first bold italics', () => {
    expect(line('First ***one***. Second ***two***.')).toBe('First one.');
  });

  it('flattens a block: code spans, an image by its alt, a hard break as a space, white space as one space', () => {
    expect(line('Run `pnpm test`  then\\\n![the chart](c.png) and ***tell me***.')).toBe('Run pnpm test then the chart and tell me.');
  });

  it('ends a sentence at an ideographic full stop', () => {
    expect(line('テストは通りました。***マージしてよいですか？***')).toBe('マージしてよいですか？');
  });

  it('is cut at 240 UTF-16 units', () => {
    const long = `***${'a'.repeat(300)}***`;
    expect(line(long)).toBe('a'.repeat(240));
  });

  it('is never cut through a surrogate pair', () => {
    const long = `***${'a'.repeat(239)}😀b***`;
    expect(line(long)).toBe('a'.repeat(239));
  });
});

describe('a deeply nested text', () => {
  // Valid Markdown nested deeper than a recursive walk's stack (MAWS's M2 review): read whole, with no throw.
  it(`is read through ${NOTICE_NEST_MAX} block quotes`, () => {
    expect(line(`${'>'.repeat(NOTICE_NEST_MAX)} Deep. ***Still read?*** Yes.`)).toBe('Still read?');
  });

  it('is read through emphasis nested fifty deep inside block quotes', () => {
    expect(line(`${'>'.repeat(NOTICE_NEST_MAX)} ${'*'.repeat(NOTICE_NEST_MAX)}x${'*'.repeat(NOTICE_NEST_MAX)} and ***this***.`)).toBe('x and this.');
  });

  it(`is read through ${NOTICE_NEST_MAX} list markers on one line`, () => {
    expect(line(`${'- '.repeat(NOTICE_NEST_MAX)}Deep. ***Still read?***`)).toBe('Still read?');
  });

  it('notifies beside a divider of three hundred stars or underscores', () => {
    expect(line(`Above.\n\n${'*'.repeat(300)}\n\nTests pass. ***Can I push?***`)).toBe('Can I push?');
    expect(line(`${'_'.repeat(300)}\n***Can I push?***`)).toBe('Can I push?');
    expect(line(`> ${'* '.repeat(300)}\n\n***Can I push?***`)).toBe('Can I push?');
  });
});

describe('a text nested past the cap', () => {
  // The parser's time grows faster than its input with nesting (10,000 nested list items took 16 s): such a text is
  // not parsed, and gives no notice.
  const timed = (text: string) => {
    const started = performance.now();
    const answer = messageNotice(text);
    return { answer, ms: performance.now() - started };
  };

  it.each([
    ['10,000 block quotes', `${'>'.repeat(10_000)} ***x***`],
    ['a run of 10,000 stars each side', `${'*'.repeat(10_000)}x${'*'.repeat(10_000)}`],
    ['10,000 list markers', `${'- '.repeat(10_000)}***x***`],
    ['10,000 numbered list markers', `${'1. '.repeat(10_000)}***x***`],
    ['10,000 underscores each side', `${'_'.repeat(10_000)}x${'_'.repeat(10_000)} ***y***`],
  ])('%s answers none, quickly', (_name, text) => {
    const { answer, ms } = timed(text);
    expect(answer).toBeNull();
    expect(ms).toBeLessThan(200);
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

describe('cutUnits', () => {
  it('leaves a short text whole, and cuts before half a pair', () => {
    expect(cutUnits('abc', 3)).toBe('abc');
    expect(cutUnits('ab😀', 3)).toBe('ab');
    expect(cutUnits('ab😀', 4)).toBe('ab😀');
  });
});
