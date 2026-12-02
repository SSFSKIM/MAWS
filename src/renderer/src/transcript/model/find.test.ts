// UX wave U3b, landing 2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27,
// Interfaces §J, acceptance 16's unit half about what counts): find's pure model. The minimum a query needs, the one fold
// (case and Unicode form, nothing else), the matches of a folded query in a part's words as offsets of those words, and
// the searched parts of a row, kind by kind. That the words are the ones the row draws is the contract test's
// (`view/find/contract.test.tsx`); here a call's line is worded by a stand-in that names its inputs.
import { describe, expect, it } from 'vitest';
import type { Cell, CellId, Row, RowId, TurnId } from './rows';
import { messageWhole } from './rows';
import { BREAK, findPartsOf, fold, matchesIn, matchesInSlices, searchable, type CallLineOf } from './find';

const at = '2026-12-02T10:00:00.000Z';
const base = (id: string) => ({ id: id as RowId, turnId: 't1' as TurnId, at });
const row = (id: string, fields: Record<string, unknown>) => ({ ...base(id), ...fields }) as unknown as Row;

// The stand-in for a call's line: which call, beside which paths, drawn where
const lineOf: CallLineOf = (cell, peers, standalone) => `${cell.label}|${peers.join(',')}|${standalone ? 'alone' : 'run'}`;

function cell(id: string, over: Partial<Cell> = {}): Cell {
  return {
    id: `cell:${id}` as CellId, toolUseId: null, toolName: 'Read', category: 'files', status: 'done', label: `Read ${id}`, paths: [`/repo/${id}.ts`],
    startedAt: at, endedAt: at, expanded: false, agent: null, background: false,
    classification: { groupable: true, category: 'files', denial: null, subagentLifecycle: null, startsGroup: false, safeguard: 'not_evaluated', humanDecision: false },
    detail: { kind: 'read', files: [{ path: `/repo/${id}.ts`, range: null }], preview: null, truncated: null },
    ...over,
  };
}

const matches = (words: string, query: string) => matchesIn(words, fold(query).folded).map(({ start, end }) => words.slice(start, end));

describe('the minimum a query needs (decision 27)', () => {
  it('searches past two characters, or at once for a Han, Hiragana, Katakana or Hangul character', () => {
    expect(['', 'a', 'ab', '  '].map(searchable)).toEqual([false, false, false, false]);
    expect(['abc', 'a b', 'ab '].map(searchable)).toEqual([true, true, true]);
    expect(['漢', 'あ', 'カ', '한', 'a한'].map(searchable)).toEqual([true, true, true, true, true]);
    expect(['é', 'ß', 'ии'].map(searchable)).toEqual([false, false, false]);
  });

  it('counts characters, not code units: two astral characters are not three', () => {
    expect(searchable('𝒜𝒜')).toBe(false);
    expect(searchable('𝒜𝒜𝒜')).toBe(true);
  });
});

describe('the fold: case and Unicode form, and nothing else', () => {
  it('folds case and keeps every folded character’s offset in the text', () => {
    const { folded, at: offsets } = fold('Find ME');
    expect(folded).toBe('find me');
    expect([...offsets]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('composes a decomposed character, and maps it to where it starts', () => {
    const { folded, at: offsets } = fold('Café x');
    expect(folded).toBe('café x');
    expect([...offsets]).toEqual([0, 1, 2, 3, 5, 6]);
  });

  it('folds no diacritic and no width: é is not e, Ａ is not a', () => {
    expect(matches('resume résumé', 'resume')).toEqual(['resume']);
    expect(matches('ＡＢＣ abc', 'abc')).toEqual(['abc']);
  });

  it('folds case fully, in every script: a final sigma is a sigma, ß is ss, a ligature its letters', () => {
    expect(matches('κόσμος', 'ΚΌΣΜΟΣ')).toEqual(['κόσμος']);
    expect(matches('ΚΌΣΜΟΣ κόσμοσ', 'κόσμος')).toEqual(['ΚΌΣΜΟΣ', 'κόσμοσ']);
    expect(matches('Straße STRASSE', 'strasse')).toEqual(['Straße', 'STRASSE']);
    expect(matches('Straße', 'STRAẞE')).toEqual(['Straße']);
    expect(matches('ﬁle', 'FILE')).toEqual(['ﬁle']);
    expect(matches('Москва', 'МОСКВА')).toEqual(['Москва']);
  });

  it('keeps accents significant in another script, and a dotless ı itself', () => {
    expect(matches('κόσμος', 'κοσμος')).toEqual([]);
    expect(matches('ёлка', 'елка')).toEqual([]);
    expect(matches('ılık', 'ilik')).toEqual([]);
  });

  it('folds two canonically equal spellings to one string, whatever the order of their marks (ᾴ)', () => {
    const composed = '\u1fb4'; // ᾴ, one code point
    const decomposed = '\u03b1\u0345\u0301'; // α, ypogegrammeni, oxia: the same character, its marks in another order
    expect(composed.normalize('NFC')).toBe(decomposed.normalize('NFC'));
    expect(fold(decomposed).folded).toBe(fold(composed).folded);
    expect(matches(`x${decomposed}y`, composed)).toEqual([decomposed]);
    expect(matches(`x${composed}y`, decomposed)).toEqual([composed]);
  });

  it('never splits a folded ß: half of its ss finds nothing', () => {
    expect(matches('Straße', 'stras')).toEqual([]);
    expect(matches('Straße', 'strasse')).toEqual(['Straße']);
  });
});

describe('the matches of a folded query (Interfaces §J)', () => {
  it('finds a query whatever the case, left to right, never overlapping', () => {
    expect(matches('Gauge gauge GAUGE', 'gauge')).toEqual(['Gauge', 'gauge', 'GAUGE']);
    expect(matchesIn('aaaa', 'aa')).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  });

  it('matches a composed query in decomposed words and the reverse, as offsets of the words given', () => {
    const decomposed = 'un café noir';
    expect(matches(decomposed, 'café')).toEqual(['café']);
    expect(matches('un café noir', 'café')).toEqual(['café']);
  });

  it('never splits a character: a query that is part of one folded character finds nothing there', () => {
    expect(matches('İstanbul', 'i')).toEqual([]); // İ folds to two code units, i and a combining dot
    expect(matches('İstanbul', 'stan')).toEqual(['stan']);
  });

  it('finds nothing for an empty query', () => {
    expect(matchesIn('anything', '')).toEqual([]);
  });

  it('never matches the break a walk puts between blocks, while a text’s own line end matches', () => {
    expect(matchesIn(`first${BREAK}second`, fold(`${BREAK}second`).folded)).toEqual([]);
    expect(matchesIn(`one${BREAK}two`, fold(`one${BREAK}two`).folded)).toEqual([]);
    expect(matches(`first${BREAK}second`, 'second')).toEqual(['second']);
    expect(matches('one\ntwo', 'one\ntwo')).toEqual(['one\ntwo']);
    expect(BREAK).not.toBe('\n');
  });
});

describe('the matches of a folded query, in slices (decision 29; the panel’s scalpel-4#1)', () => {
  // Runs the slices to their end, counting them
  function sliced(words: string, query: string, slice: number): { found: { start: number; end: number }[]; slices: number } {
    const steps = matchesInSlices(words, fold(query).folded, slice);
    let slices = 1;
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) return { found: step.value, slices };
      slices += 1;
    }
  }

  it('finds what one scan finds, whatever the slice, a match across a slice’s edge included', () => {
    const texts = [
      'Gauge gauge GAUGE gauge',
      'aaaaaaaaa',
      'un café noir, un café noir — café',
      'Straße STRASSE strasse ß',
      'İstanbul istanbul stan',
      `one${BREAK}gauge two gauge\r\ngauge`,
      'flag 🇫🇷🇩🇪 and 👩‍👩‍👧 gauge 👩‍👩‍👧 gauge',
    ];
    for (const words of texts)
      for (const query of ['gauge', 'aa', 'café', 'strasse', 'stan', 'ss', '🇩🇪', '👩‍👩‍👧 gauge', 'gauge\r\ngauge'])
        for (const slice of [1, 2, 3, 5, 8, 1000]) expect(sliced(words, query, slice).found, `${words} / ${query} / ${slice}`).toEqual(matchesIn(words, fold(query).folded));
  });

  it('scans a long text with characters past ASCII in many slices, and finds every match', () => {
    const words = Array.from({ length: 2000 }, (_, i) => (i % 97 === 0 ? 'a gauge — here' : 'filler — words')).join('\n');
    const { found, slices } = sliced(words, 'gauge', 4096);
    expect(found).toEqual(matchesIn(words, 'gauge'));
    expect(found).toHaveLength(21);
    expect(slices).toBeGreaterThanOrEqual(Math.floor(words.length / 4096));
  });
});

describe('a message’s whole text (Interfaces §J)', () => {
  it('is a hand-back’s report, else the peer’s body, else the body, else the line’s words', () => {
    const message = (fields: Record<string, unknown>) => row('m', { kind: 'agent_message', direction: 'from_child', from: null, to: null, text: 'the line', flow: 'in', ...fields }) as Extract<Row, { kind: 'agent_message' }>;
    expect(messageWhole(message({ report: 'the report', body: 'the body' }))).toBe('the report');
    expect(messageWhole(message({ peer: { body: 'the peer’s body' }, body: 'the body' }))).toBe('the peer’s body');
    expect(messageWhole(message({ body: 'the body' }))).toBe('the body');
    expect(messageWhole(message({}))).toBe('the line');
  });
});

describe('the searched parts of a row, kind by kind (Interfaces §J)', () => {
  const user = (fields: Record<string, unknown> = {}) => row('u', { kind: 'user', messageUuid: null, text: 'Look at this', attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false, ...fields });

  it('a bubble: each text segment read from its drawing, each pasted block by its own text under its chip', () => {
    const pasted = (n: number, text: string) => ({ kind: 'text', name: `Pasted text #${n}`, bytes: text.length, dataUrl: null, mediaType: 'text/plain', text });
    const text = 'Before\n[Pasted text #1 +2 lines]\nbetween\n[Pasted text #2 +1 lines]';
    const bubble = user({ text, attachments: [pasted(1, 'one\ntwo'), pasted(2, 'three')], placeholders: [text.indexOf('[Pasted text #1'), text.indexOf('[Pasted text #2')] });
    expect(findPartsOf(bubble, lineOf)).toEqual([
      { target: 'u', scope: 'text:0', words: null, opens: null },
      { target: 'u', scope: 'pasted:1', words: 'one\ntwo', opens: 'pasted:u:1' },
      { target: 'u', scope: 'text:1', words: null, opens: null },
      { target: 'u', scope: 'pasted:2', words: 'three', opens: 'pasted:u:2' },
    ]);
  });

  it('a message of several comments: one part per comment that has words', () => {
    const anchor = { kind: 'none', label: 'a note' };
    const comments = user({ comments: [{ anchor, text: 'first' }, { anchor, text: '  ' }, { anchor, text: 'third' }] });
    expect(findPartsOf(comments, lineOf).map((part) => part.scope)).toEqual(['comment:0', 'comment:2']);
  });

  it('the consent line: none, it is cut with an ellipsis and opens onto nothing', () => {
    expect(findPartsOf(user({ consent: { kind: 'command', subject: 'make build' } }), lineOf)).toEqual([]);
  });

  it('an answer, commentary and a cut reply: their text, read; none while live', () => {
    const text = (fields: Record<string, unknown>) => row('a', { kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'words', live: false, phase: 'answer', model: null, ...fields });
    const read = [{ target: 'a', scope: 'text', words: null, opens: null }];
    expect(findPartsOf(text({}), lineOf)).toEqual(read);
    expect(findPartsOf(text({ phase: 'commentary' }), lineOf)).toEqual(read);
    expect(findPartsOf(text({ cut: true }), lineOf)).toEqual(read);
    expect(findPartsOf(text({ live: true }), lineOf)).toEqual([]);
  });

  it('a message tool’s message: its text, read; none while it waits for its result', () => {
    const message = (pending: boolean) => row('h', { kind: 'to_human', toolUseId: 'toolu_1', text: 'For you', pending });
    expect(findPartsOf(message(false), lineOf)).toEqual([{ target: 'h', scope: 'text', words: null, opens: null }]);
    expect(findPartsOf(message(true), lineOf)).toEqual([]);
  });

  it('a message’s line: what it opens onto, under its line; the line’s own words are no part', () => {
    const message = row('m', { kind: 'agent_message', direction: 'from_child', from: null, to: null, text: 'the preview', flow: 'in', body: 'the whole body' });
    expect(findPartsOf(message, lineOf)).toEqual([{ target: 'm', scope: 'body', words: 'the whole body', opens: 'line:m' }]);
  });

  it('a notice: its whole sentence, then its detail when it has one, each under its line', () => {
    const notice = (detail: string | null) => row('n', { kind: 'notice', class: 'task', outcome: 'completed', text: 'Task done', durationMs: 65_000, detail, taskId: null, toolUseId: null, outputFile: null });
    expect(findPartsOf(notice('what it said'), lineOf)).toEqual([
      { target: 'n', scope: 'sentence', words: 'Task done · 1m 05s', opens: 'line:n' },
      { target: 'n', scope: 'detail', words: 'what it said', opens: 'line:n' },
    ]);
    expect(findPartsOf(notice(null), lineOf).map((part) => part.scope)).toEqual(['sentence']);
  });

  it('a command’s output: read for markdown, its own text for a terminal’s; its clamp is a clip, not a disclosure', () => {
    const output = (plain: boolean) => row('c', { kind: 'local_command', messageUuid: null, text: 'Total cost: $0.01', ...(plain && { plain: true }) });
    expect(findPartsOf(output(false), lineOf)).toEqual([{ target: 'c', scope: 'output', words: null, opens: null }]);
    expect(findPartsOf(output(true), lineOf)).toEqual([{ target: 'c', scope: 'output', words: 'Total cost: $0.01', opens: null }]);
  });

  it('a call standing alone: its line, worded alone; none for a thought', () => {
    const call = cell('a');
    expect(findPartsOf({ ...base('cell:a'), kind: 'cell', ...call } as Row, lineOf)).toEqual([{ target: 'cell:a', scope: 'line:cell:a', words: 'Read a||alone', opens: null }]);
    const thought = cell('t', { detail: { kind: 'thinking', text: 'hmm', durationMs: null, recordedMs: null } });
    expect(findPartsOf({ ...base('cell:t'), kind: 'cell', ...thought } as Row, lineOf)).toEqual([]);
  });

  it('a run: one part per call, worded beside the run’s paths; nothing for its own line or a thought in it', () => {
    const thought = cell('t', { paths: [], detail: { kind: 'thinking', text: 'hmm', durationMs: null, recordedMs: null } });
    const run = row('g', { kind: 'group', state: 'completed', cells: [cell('a'), thought, cell('b')], summary: 'Read 2 files', counts: { added: 0, removed: 0 }, icon: 'files', expanded: false });
    expect(findPartsOf(run, lineOf)).toEqual([
      { target: 'cell:a', scope: 'line:cell:a', words: 'Read a|/repo/a.ts,/repo/b.ts|run', opens: null },
      { target: 'cell:b', scope: 'line:cell:b', words: 'Read b|/repo/a.ts,/repo/b.ts|run', opens: null },
    ]);
  });

  it('every other kind: none', () => {
    const others: Row[] = [
      row('1', { kind: 'time', label: 'Today' }),
      row('2', { kind: 'thinking', messageUuid: null, text: 'thought', live: false, durationMs: null, recordedMs: null }),
      row('3', { kind: 'error', severity: 'error', text: 'Failed', attempt: null }),
      row('4', { kind: 'gap', text: 'Earlier history isn’t available' }),
      row('5', { kind: 'boundary', boundaryKind: 'compaction', text: 'Compacted', detail: 'summary words', hiddenRows: 0, revealed: false }),
      row('6', { kind: 'bash', command: 'ls', stdout: 'a', stderr: '', exitCode: 0, cwd: null }),
      row('7', { kind: 'activity', activity: 'compacting', since: at }),
      row('8', { kind: 'record_fold', stretch: 's', open: false }),
      row('9', { kind: 'plan', toolUseId: 'toolu_p', plan: 'the plan', outcome: null, feedback: null }),
    ];
    expect(others.map((other) => findPartsOf(other, lineOf))).toEqual(others.map(() => []));
  });
});
