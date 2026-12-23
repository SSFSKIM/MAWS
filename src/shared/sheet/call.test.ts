// A stored call of the sheet (X7) read with no record: its result's first line held to the pinned grammar, and the
// entries of the call paired with their ids by the grammar's own rule (§B `call.ts`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { callEntries, parseSheetResult } from './call';

const GRAMMAR = join(__dirname, '../../../test/fixtures/sheet/set/grammar');
const EXAMPLES = JSON.parse(readFileSync(join(GRAMMAR, 'result.examples.json'), 'utf8')) as { input: unknown; result: string; parsed: unknown }[];
const example = (first: RegExp) => {
  const found = EXAMPLES.find((call) => first.test(call.result));
  if (found === undefined) throw new Error(`no stored call of the pin's examples begins ${first}`);
  return found;
};

describe('the result’s grammar', () => {
  it('parses every stored call of the pin to its `parsed`', () => {
    expect(EXAMPLES.length).toBeGreaterThan(0);
    for (const call of EXAMPLES) expect(parseSheetResult(call.result), call.result).toStrictEqual(call.parsed);
  });

  it('answers null for a first line that is not of the grammar', () => {
    for (const text of ['Added q1,q2.', 'Revised q3.', 'Withdrew q2. Added q1.', 'Added q1. ', 'Nothing done', 'InputValidationError: AskUserQuestion failed due to the following issue:', '']) {
      expect(parseSheetResult(text), text).toBeNull();
    }
  });
});

describe('callEntries', () => {
  it('pairs the entries of a call that partly succeeded with their ids, and gives the refused one and why', () => {
    const call = example(/^Added q7 \(entry 1\), q8 \(entry 4\)\. Revised q3/);
    const read = callEntries(call.input, call.result);
    expect(read.entries.map(({ entry, id, revision, outcome }) => ({ entry, id, revision, outcome }))).toEqual([
      { entry: 1, id: 'q7', revision: null, outcome: 'added' },
      { entry: 2, id: 'q3', revision: 2, outcome: 'revised' },
      { entry: 3, id: null, revision: null, outcome: 'refused' },
      { entry: 4, id: 'q8', revision: null, outcome: 'added' },
    ]);
    expect(read.entries[2]).toMatchObject({ question: 'Is this check right?', header: null, options: [], multiSelect: false });
    expect(read.notDone).toBe('Not done: entry 3, the reference src/x.ts could not be read: permission denied. q5 is not open (answered at 14:05).');
    expect(read.notDone).toContain('the reference src/x.ts could not be read: permission denied');
    expect(read.withdrew).toEqual([]);
  });

  it('pairs added entries by place when no item carries its entry', () => {
    const call = example(/^Added q7, q8\. Revised q3 \(revision 2\)\. Withdrew q2\./);
    const read = callEntries(call.input, call.result);
    expect(read.entries.map(({ entry, id, outcome }) => ({ entry, id, outcome }))).toEqual([
      { entry: 1, id: 'q7', outcome: 'added' },
      { entry: 2, id: 'q3', outcome: 'revised' },
      { entry: 3, id: 'q8', outcome: 'added' },
    ]);
    expect(read.withdrew).toEqual(['q2']);
    expect(read.notDone).toBeNull();
  });

  it('refuses every entry of a foreclosed call and says to call again', () => {
    const call = example(/^Nothing done\.\nNot done: the sheet could not be written/);
    const read = callEntries(call.input, call.result);
    expect(read.result).toEqual({ form: 'nothing' });
    expect(read.entries.map(({ id, outcome }) => ({ id, outcome }))).toEqual([{ id: null, outcome: 'refused' }]);
    expect(read.notDone).toMatch(/call again\.$/);
  });

  it('draws no id for a call whose outcome is not known, nor for one with no result yet', () => {
    const call = example(/^Outcome not known yet\./);
    for (const text of [call.result, null]) {
      const read = callEntries(call.input, text);
      expect(read.entries.map(({ id, outcome }) => ({ id, outcome }))).toEqual([{ id: null, outcome: 'unknown' }]);
      expect(read.notDone).toBeNull();
      expect(read.withdrew).toEqual([]);
    }
    // A revise draws no id either: the grammar's "a reader draws no ids for such a call".
    const revise = { ask: [{ id: 'q3', question: 'Ship the migration today?' }, { question: 'Rename the settings page?' }] };
    for (const text of [call.result, null]) {
      expect(callEntries(revise, text).entries.map(({ id, revision, outcome }) => ({ id, revision, outcome }))).toEqual([
        { id: null, revision: null, outcome: 'unknown' },
        { id: null, revision: null, outcome: 'unknown' },
      ]);
    }
  });

  it('pairs a call of today’s form that the sheet answered by the same rules: its `questions` are its entries, and none revises', () => {
    const questions = [
      { question: 'Keep the export?', header: '', options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }], multiSelect: false, id: 'q1' },
      { question: 'Which log level?', header: 'Logs', options: [{ label: 'info', description: '' }, { label: 'warn', description: '' }], multiSelect: true },
    ];
    expect(callEntries({ questions, async: true }, 'Added q4, q5.\nThis session’s questions now go on the question sheet.')).toMatchObject({
      entries: [
        { entry: 1, id: 'q4', outcome: 'added', header: null, question: 'Keep the export?', options: ['Yes', 'No'], multiSelect: false },
        { entry: 2, id: 'q5', outcome: 'added', header: 'Logs', question: 'Which log level?', options: ['info', 'warn'], multiSelect: true },
      ],
      withdrew: [],
      notDone: null,
    });
    const partly = callEntries({ questions }, 'Added q4 (entry 2).\nNot done: entry 1, the sheet holds 500 open questions.\nThis session’s questions now go on the question sheet.');
    expect(partly.entries.map(({ id, outcome }) => [id, outcome])).toEqual([[null, 'refused'], ['q4', 'added']]);
    expect(partly.notDone).toBe('Not done: entry 1, the sheet holds 500 open questions.');
  });

  it('reads a result that is not of the grammar as no result: a denial', () => {
    const read = callEntries({ ask: [{ question: 'Ship?' }] }, 'InputValidationError: AskUserQuestion failed due to the following issue:\nask: too many');
    expect(read.result).toBeNull();
    expect(read.entries.map(({ id, outcome }) => ({ id, outcome }))).toEqual([{ id: null, outcome: 'unknown' }]);
    expect(read.notDone).toBeNull();
  });
});
