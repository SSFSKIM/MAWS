// Which tool answered a call of the question tool, read from its result, and the questions today's tool made of a call
// in the sheet's form. The results are sminos's own words (doperpowers #967: `onSheetResult`, `fromSheet`).
import { describe, expect, it } from 'vitest';
import { ASYNC_RESULT, SHEET_TOOL, askedOfSheetCall, isSheetAnswered, maySheetAnswer, nothingAsked } from './form';

const TODAY = { questions: [{ question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '80', description: '' }, { label: '8080', description: '' }] }] };
const SHEET = { ask: [{ question: 'Which port?', options: [{ label: '80' }, { label: '8080' }] }] };
const NO_SHEET = 'This session has no question sheet now: its questions have no ids, and none can be revised or withdrawn.';
const CHANGE = "This session's questions now go on the question sheet: this call returned at once; the answers reach you in a later message, so go on with what does not depend on them.";
const ok = (text: string) => ({ text, isError: false });

describe('who answered a question call', () => {
  it.each([
    ['the sheet, its own form', SHEET, ok('Added q1.'), true],
    ['the sheet, today’s form', TODAY, ok(`Added q1.\n${CHANGE}`), true],
    ['the sheet, today’s form, nothing done', TODAY, ok('Nothing done.\nNot done: entry 1, the sheet holds 500 open questions.'), true],
    ['the sheet, today’s form, the outcome not known', TODAY, ok('Outcome not known yet.'), true],
    ['today’s tool, its own form', TODAY, ok(ASYNC_RESULT), false],
    ['today’s tool, its own form, waited', TODAY, ok('Your questions have been answered: "Which port?"="80". You can now continue with these answers in mind.'), false],
    ['today’s tool, the sheet’s form', SHEET, ok(`${ASYNC_RESULT}\n${NO_SHEET}`), false],
    ['no result yet, the sheet’s form', SHEET, null, true],
    ['no result yet, today’s form', TODAY, null, false],
    ['denied, the sheet’s form', SHEET, { text: 'InputValidationError: AskUserQuestion failed', isError: true }, true],
    ['denied, today’s form', TODAY, { text: 'Added q1.', isError: true }, false],
    ['the sheet’s form, a result of neither tool', SHEET, ok('[Old tool result content cleared]'), true],
  ])('%s', (_name, input, result, sheet) => {
    expect(isSheetAnswered(SHEET_TOOL, input, result)).toBe(sheet);
  });

  it('is the sheet for no other tool’s `questions`, whatever its result reads', () => {
    for (const name of ['AskUserQuestion', 'mcp__other__quiz']) {
      expect(maySheetAnswer(name, TODAY)).toBe(false);
      expect(isSheetAnswered(name, TODAY, ok('Added q1.'))).toBe(false);
    }
    expect(maySheetAnswer(SHEET_TOOL, TODAY)).toBe(true);
  });
});

describe('what today’s tool made of a call in the sheet’s form', () => {
  const two = [{ label: 'A' }, { label: 'B' }];
  it('asks each new entry with its context and files above the question, the recommended option marked, no HTML page as a preview', () => {
    const input = {
      ask: [
        { question: 'Two are free. Which port?', context: 'Two are free.', references: [{ path: 'conf/a.ini' }, { path: '/etc/b', lines: [3, 9] }], options: [{ label: '80', description: 'The usual one.', recommended: true }, { label: '8080', preview: 'listen 8080' }] },
        { question: 'Which parts?', header: 'Parts', multiSelect: true, options: [{ label: 'A', preview: '<p>x</p>', previewFormat: 'html' }, { label: 'B' }] },
      ],
    };
    expect(askedOfSheetCall(input, `${ASYNC_RESULT}\n${NO_SHEET}`)).toEqual([
      {
        question: 'Two are free.\n\nFiles: conf/a.ini, /etc/b (lines 3 to 9)\n\nTwo are free. Which port?', header: 'Which port?', multiSelect: false,
        options: [{ label: '80 (Recommended)', description: 'The usual one.', preview: null }, { label: '8080', description: null, preview: 'listen 8080' }],
      },
      { question: 'Which parts?', header: 'Parts', multiSelect: true, options: [{ label: 'A', description: null, preview: null }, { label: 'B', description: null, preview: null }] },
    ]);
  });

  it('leaves out the revises and the entries its result names as not asked', () => {
    const input = { ask: [{ question: 'In words?' }, { question: 'One?', options: two }, { question: 'One?', options: two }, { id: 'q3', question: 'Changed?', options: two }, { question: 'Two?', options: two }], withdraw: ['q4'] };
    const result = [ASYNC_RESULT, NO_SHEET, 'Not asked: entry 1, it has no options, and a question takes 2 to 4 here; ask it so, or in your own text. entry 3, it is asked twice.', 'Not done: q3 and q4 stand as they were.'].join('\n');
    expect(askedOfSheetCall(input, result).map((q) => q.question)).toEqual(['One?', 'Two?']);
  });

  it('says why it asked nothing, and stays the sheet’s form', () => {
    const result = ['Nothing asked.', NO_SHEET, 'Not asked: entry 1, it has no options, and a question takes 2 to 4 here; ask it so, or in your own text.', 'Not done: q4 stands as it was.'].join('\n');
    expect(isSheetAnswered(SHEET_TOOL, { ask: [{ question: 'In words?' }], withdraw: ['q4'] }, ok(result))).toBe(true);
    expect(nothingAsked(result)).toBe('Not asked: entry 1, it has no options, and a question takes 2 to 4 here; ask it so, or in your own text. Not done: q4 stands as it was.');
    expect(nothingAsked('Nothing done.\nNot done: q4 is not open.')).toBeNull();
  });
});
