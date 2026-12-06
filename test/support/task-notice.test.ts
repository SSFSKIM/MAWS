// The Task Board's notice as the live rigs read it (./task-notice.ts; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §24): the pinned grammar's own pattern reads each of its second-form examples to its task, words and clause, and none of its
// near-misses nor any first-form text; a note holding a quotation mark and a line break is read back whole from a
// message's decoded text, where a serialized row would have escaped its quotation twice. The Task Board's B8 (M2;
// docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §39, §41): the fourth form, a deferral's, read to its day. B8's
// M5 (§44, §46): the fifth form, another session's done, and the sixth, another session's reopen, each read as its own act
// with no words.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { holdsNotice, isNotice, NOTICE_V2, NOTICE_V4, NOTICE_V5, NOTICE_V6, NOTICE_WORDS_MAX, noticesIn, readNotice } from './task-notice';

const GRAMMAR = join(__dirname, '../fixtures/task-board/set/grammar');
const examples = (JSON.parse(readFileSync(join(GRAMMAR, 'texts.examples.json'), 'utf8')) as { form: string; kind?: string; task?: string; text: string; words?: string; clause?: string; agent?: string | null; outcomeForm?: number | null; until?: string | null }[]).filter((example) => example.form === 'notice');
const nearMisses = JSON.parse(readFileSync(join(GRAMMAR, 'texts.near-misses.json'), 'utf8')) as { text: string; why: string }[];
const notice = (head: string, task: string, words: string, clause = 'you assigned') => `[tasks v2] The human ${head}, a task ${clause}: ${JSON.stringify(words)}. The task whole: sminos task show ${task}`;
const ASKER = { clause: 'asker', agent: null } as const;

describe('the notice of the second form, as the pinned grammar gives it', () => {
  it('is the pin’s pattern, whole, its one group the task', () => {
    expect(NOTICE_V2.source.startsWith('^\\[tasks v2\\] ')).toBe(true);
    expect(NOTICE_V2.source.endsWith('\\1$')).toBe(true);
  });

  it('reads each second-form example of the pin to its act, task, words and clause, and no first-form one', () => {
    const second = examples.filter((example) => example.outcomeForm === 2);
    expect(second.length).toBeGreaterThanOrEqual(5);
    for (const example of second) {
      const read = readNotice(example.text);
      expect(read, example.text.slice(0, 80)).not.toBeNull();
      // the cut one keeps the words' first 1,499 code points and then "…"
      const words = read!.cut ? `${[...example.words!].slice(0, NOTICE_WORDS_MAX - 1).join('')}…` : example.words;
      expect({ kind: read!.kind, task: read!.task, words: read!.words, clause: read!.clause, agent: read!.agent }).toEqual({ kind: example.kind, task: example.task, words, clause: example.clause, agent: example.agent });
    }
    for (const clause of ['asker', 'successor', 'subagent']) expect(second.some((example) => example.clause === clause), clause).toBe(true);
    expect(second.some((example) => readNotice(example.text)!.cut)).toBe(true); // the cut one, at its 1,500 code points
    for (const example of examples.filter((entry) => ![2, 4, 5, 6].includes(entry.outcomeForm ?? 1))) expect(readNotice(example.text), example.text).toBeNull();
  });

  it('reads none of the pin’s near-misses', () => {
    expect(nearMisses.length).toBeGreaterThan(0);
    for (const { text, why } of nearMisses) expect(readNotice(text), why).toBeNull();
  });

  it('reads a note with a quotation mark and a line break back whole, and holds the words to the grammar’s bounds', () => {
    const note = 'use "account B"\nthen sign out';
    expect(readNotice(notice('marked t7 done', 't7', note))).toEqual({ kind: 'done', task: 't7', words: note, ...ASKER, cut: false });
    expect(readNotice(notice('declined t9', 't9', note))).toEqual({ kind: 'declined', task: 't9', words: note, ...ASKER, cut: false });
    expect(readNotice(notice('commented on t4', 't4', note))).toEqual({ kind: 'comment', task: 't4', words: note, ...ASKER, cut: false });
    expect(readNotice('[tasks v2] The human marked t5 done, a task you assigned. The task whole: sminos task show t5')).toEqual({ kind: 'done', task: 't5', words: '', ...ASKER, cut: false });
    expect(readNotice(notice('marked t7 done', 't7', 'x'.repeat(NOTICE_WORDS_MAX)))).not.toBeNull();
    expect(readNotice(notice('marked t7 done', 't7', 'x'.repeat(NOTICE_WORDS_MAX + 1)))).toBeNull();
    expect(readNotice(notice('marked t7 done', 't7', 'a \ud800 b'))).toBeNull(); // JSON.stringify writes a lone surrogate as an escape the pattern lets through
    const short = `[tasks v2] The human marked t7 done, a task you assigned: "${'x'.repeat(10)}…". Their words are cut here; the rest is in the task: sminos task show t7`;
    expect(readNotice(short)).toBeNull(); // cut, but not at 1,500
    // a short, uncut note that quotes the cut sentence is the whole tail's to judge, not the words'
    const quoting = 'they wrote. Their words are cut here; the rest is in the task: sminos task show t7';
    expect(readNotice(notice('marked t7 done', 't7', quoting))).toEqual({ kind: 'done', task: 't7', words: quoting, ...ASKER, cut: false });
  });

  it('takes a log event’s text as the notice only whole: a second line after it is not the notice', () => {
    const note = 'use "account B"\nthen sign out';
    const text = notice('marked t7 done', 't7', note);
    expect(isNotice(text, { kind: 'done', task: 't7', words: note, ...ASKER })).toBe(true);
    expect(isNotice(`${text}\nRotate the signing key`, { kind: 'done', task: 't7', words: note, ...ASKER })).toBe(false);
    expect(holdsNotice([`${text}\nRotate the signing key`], { kind: 'done', task: 't7', words: note, ...ASKER })).toBe(true); // a wrapped message is scanned by line
    expect(isNotice(text, { kind: 'done', task: 't7', words: 'use', ...ASKER })).toBe(false);
  });

  it('finds a notice on its own line of a message’s decoded text, and not in a serialized row, where it is escaped twice', () => {
    const note = 'use "account B"\nthen sign out';
    const text = notice('marked t7 done', 't7', note);
    const envelope = `<cross-session-message from-name="tasks">\n${text}\n</cross-session-message>`;
    expect(noticesIn([envelope])).toEqual([{ kind: 'done', task: 't7', words: note, ...ASKER, cut: false }]);
    expect(holdsNotice([envelope], { kind: 'done', task: 't7', words: note, ...ASKER })).toBe(true);
    expect(holdsNotice([envelope], { kind: 'done', task: 't7', words: 'use "account B"', ...ASKER })).toBe(false);
    expect(holdsNotice([envelope], { kind: 'comment', task: 't7', words: note, ...ASKER })).toBe(false);
    expect(holdsNotice([envelope], { kind: 'done', task: 't70', words: note, ...ASKER })).toBe(false);
    expect(holdsNotice([JSON.stringify({ type: 'user', message: { content: envelope } })], { kind: 'done', task: 't7', words: note, ...ASKER })).toBe(false);
  });

  it('reads the clause: which conversation the notice says assigned the task, held against the one a reader expects', () => {
    const note = 'logged in with account B';
    const successor = notice('marked t7 done', 't7', note, 'assigned by the conversation this one replaced at a /clear');
    const subagent = notice('marked t7 done', 't7', note, 'your subagent a1b2c3d4e5f60718 assigned');
    expect(readNotice(successor)).toEqual({ kind: 'done', task: 't7', words: note, clause: 'successor', agent: null, cut: false });
    expect(readNotice(subagent)).toEqual({ kind: 'done', task: 't7', words: note, clause: 'subagent', agent: 'a1b2c3d4e5f60718', cut: false });
    const asker = { kind: 'done', task: 't7', words: note, ...ASKER } as const;
    expect(isNotice(notice('marked t7 done', 't7', note), asker)).toBe(true);
    expect(isNotice(successor, asker)).toBe(false);
    expect(holdsNotice([subagent], asker)).toBe(false);
    expect(holdsNotice([subagent], { ...asker, clause: 'subagent', agent: 'a1b2c3d4e5f60718' })).toBe(true);
    expect(holdsNotice([subagent], { ...asker, clause: 'subagent', agent: 'b1b2c3d4e5f60718' })).toBe(false);
  });
});

describe('the notice of the fourth form, a deferral’s, as the pinned grammar gives it', () => {
  const deferral = (word: string, task: string, words: string | null, clause = 'you assigned') =>
    `[tasks v4] The human deferred ${task} ${word}, a task ${clause}${words === null ? '' : `: ${JSON.stringify(words)}`}. It stays open. The task whole: sminos task show ${task}`;

  it('is the pin’s pattern, whole, its first group the task and its second the day', () => {
    expect(NOTICE_V4.source.startsWith('^\\[tasks v4\\] ')).toBe(true);
    expect(NOTICE_V4.source.endsWith('\\1$')).toBe(true);
  });

  it('reads each fourth-form example of the pin to a deferral, its task, day, words and clause, and the cut one at its 1,500 code points', () => {
    const fourth = examples.filter((example) => example.outcomeForm === 4);
    expect(fourth.length).toBeGreaterThanOrEqual(5);
    for (const example of fourth) {
      const read = readNotice(example.text);
      expect(read, example.text.slice(0, 80)).not.toBeNull();
      const words = read!.cut ? `${[...example.words!].slice(0, NOTICE_WORDS_MAX - 1).join('')}…` : example.words;
      expect({ kind: read!.kind, task: read!.task, until: read!.until, words: read!.words, clause: read!.clause, agent: read!.agent }).toEqual({ kind: 'deferred', task: example.task, until: example.until, words, clause: example.clause, agent: example.agent });
    }
    for (const clause of ['asker', 'successor', 'subagent']) expect(fourth.some((example) => example.clause === clause), clause).toBe(true);
    expect(fourth.some((example) => example.until === null) && fourth.some((example) => example.until !== null)).toBe(true);
    expect(fourth.some((example) => readNotice(example.text)!.cut)).toBe(true);
  });

  it('reads none of the pin’s fourth-form near misses, nor a day the calendar does not have', () => {
    const near = nearMisses.filter(({ text }) => text.startsWith('[tasks v4]'));
    expect(near.length).toBeGreaterThanOrEqual(3);
    for (const { text, why } of near) expect(readNotice(text), why).toBeNull();
    expect(readNotice(deferral('until 2026-12-10', 't9', 'after the release'))).toEqual({ kind: 'deferred', task: 't9', until: '2026-12-10', words: 'after the release', clause: 'asker', agent: null, cut: false });
    expect(readNotice(deferral('until 2026-02-30', 't9', 'after the release'))).toBeNull();
    expect(readNotice(deferral('until 2026-13-01', 't9', null))).toBeNull();
    expect(readNotice(deferral('until 0000-01-01', 't9', null)), 'year zero: the pinned composer writes no year before one').toBeNull();
  });

  it('holds a deferral to its day and words: a notice of another day, or none, is not the one a reader expects', () => {
    const want = { kind: 'deferred', task: 't9', words: 'after the release', clause: 'asker', agent: null, until: '2026-12-10' } as const;
    const text = deferral('until 2026-12-10', 't9', 'after the release');
    expect(isNotice(text, want)).toBe(true);
    expect(isNotice(deferral('until 2026-12-11', 't9', 'after the release'), want)).toBe(false);
    expect(isNotice(deferral('with no date', 't9', 'after the release'), want)).toBe(false);
    expect(isNotice(deferral('with no date', 't9', 'after the release'), { ...want, until: null })).toBe(true);
    expect(isNotice(deferral('with no date', 't6', null), { ...want, task: 't6', words: '', until: null })).toBe(true);
    expect(isNotice(text, { kind: 'comment', task: 't9', words: 'after the release', clause: 'asker', agent: null }), 'a deferral is no comment, though its outcome’s kind is one').toBe(false);
    const envelope = `<cross-session-message from-name="tasks">\n${text}\n</cross-session-message>`;
    expect(holdsNotice([envelope], want)).toBe(true);
  });
});

describe('the notices of the fifth and the sixth form, another session’s done and reopen, as the pinned grammar gives them', () => {
  const ASKER_CLAUSE = { clause: 'asker', agent: null } as const;

  it('are the pin’s patterns, whole, each one group the task', () => {
    expect([NOTICE_V5.source.startsWith('^\\[tasks v5\\] '), NOTICE_V6.source.startsWith('^\\[tasks v6\\] ')]).toEqual([true, true]);
    expect([NOTICE_V5.source.endsWith('\\1$'), NOTICE_V6.source.endsWith('\\1$')]).toEqual([true, true]);
  });

  it('read each fifth- and sixth-form example of the pin as its own act, its task and clause, with no words: the notice quotes none', () => {
    for (const [form, kind] of [[5, 'session-done'], [6, 'session-reopen']] as const) {
      const of = examples.filter((example) => example.outcomeForm === form);
      expect(of.length, String(form)).toBe(3);
      for (const example of of) {
        expect(readNotice(example.text), example.text).toEqual({ kind, task: example.task, words: '', clause: example.clause, agent: example.agent, cut: false });
      }
      for (const clause of ['asker', 'successor', 'subagent']) expect(of.some((example) => example.clause === clause), `${form} ${clause}`).toBe(true);
    }
  });

  it('read none of the pin’s fifth- and sixth-form near misses: the human’s word, words after the clause, two ids, a done under the sixth’s label', () => {
    const near = nearMisses.filter(({ text }) => text.startsWith('[tasks v5]') || text.startsWith('[tasks v6]'));
    expect(near.length).toBeGreaterThanOrEqual(7);
    for (const { text, why } of near) expect(readNotice(text), why).toBeNull();
  });

  it('hold each to its act: another session’s done is no human’s done, and its reopen no comment', () => {
    const done = '[tasks v5] Another session marked t7 done, a task you assigned. Its note is in the task: sminos task show t7';
    const reopen = '[tasks v6] Another session reopened t7, a task you assigned. Its comment is in the task: sminos task show t7';
    expect(isNotice(done, { kind: 'session-done', task: 't7', words: '', ...ASKER_CLAUSE })).toBe(true);
    expect(isNotice(done, { kind: 'done', task: 't7', words: '', ...ASKER_CLAUSE })).toBe(false);
    expect(isNotice(reopen, { kind: 'session-reopen', task: 't7', words: '', ...ASKER_CLAUSE })).toBe(true);
    expect(isNotice(reopen, { kind: 'comment', task: 't7', words: '', ...ASKER_CLAUSE })).toBe(false);
    expect(isNotice(done, { kind: 'session-done', task: 't7', words: 'ran the migration', ...ASKER_CLAUSE }), 'the note is in the task, never the notice').toBe(false);
    const envelope = `<cross-session-message from-name="tasks">\n${done}\n${reopen}\n</cross-session-message>`;
    expect(noticesIn([envelope]).map((notice) => notice.kind)).toEqual(['session-done', 'session-reopen']);
    expect(holdsNotice([envelope], { kind: 'session-reopen', task: 't7', words: '', ...ASKER_CLAUSE })).toBe(true);
  });
});
