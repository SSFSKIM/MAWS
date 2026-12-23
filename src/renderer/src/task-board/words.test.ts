// What the list and the card say of a task (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, "The look",
// K4 to K14), from the pin's own examples changed only where a case needs it.
import { formatClock, formatDayTime, formatShortDate } from '@shared/app/date-format';
import type { BoardCloser, BoardOutcome, BoardTask } from '@shared/task-board/model';
import { describe, expect, it } from 'vitest';
import { pinTask } from './test-support/pin';
import { askerName, askerSentence, closedHowOf, closedOrder, closerOf, closingOf, cutTo, dayOf, deferDays, dueOf, historyOf, laterDay, sentLine, shortDayOf, stateWord, subagentOf, weekdayOf, whenOf } from './words';

const AGENT = { session: '5eed0000-0000-4000-8000-0000000000a1', alias: 'importer', agent: null };
const outcome = (changes: Partial<BoardOutcome> = {}): BoardOutcome => ({ key: 't1.1', seq: 4, kind: 'done', at: '2026-11-27T16:15:00.000Z', revision: 2, text: 'logged in', wake: false, shown: null, send: null, endedLine: null, ...changes });

describe('who asked, and in what state (K5)', () => {
  it('names the asker by its alias, else "session" and the first eight of its id, and a subagent by its name, else its id', () => {
    expect(askerName(pinTask())).toBe('session 5eed0000');
    expect(askerName(pinTask({ askers: [{ ...pinTask().askers[0]!, alias: 'importer' }] }))).toBe('importer');
    expect(subagentOf(pinTask())).toBeNull();
    expect(subagentOf(pinTask({ askers: [{ ...pinTask().askers[0]!, agent: { id: 'a1b2', name: 'reviewer' } }] }))).toBe('reviewer');
    expect(subagentOf(pinTask({ askers: [{ ...pinTask().askers[0]!, agent: { id: 'a1b2', name: null } }] }))).toBe('a1b2');
  });

  it('reads running, ended, and stopped for a stopped, a gone and an unknown target alike', () => {
    expect(['running', 'stopped', 'ended', 'gone', 'unknown'].map((state) => stateWord({ ...pinTask().target, state: state as never }))).toEqual(['running', 'stopped', 'ended', 'stopped', 'stopped']);
    expect(stateWord({ ...pinTask().target, state: 'gone', runner: 'maws' })).toBe('stopped');
  });
});

describe('what the card says of its asker (K10)', () => {
  const named = { askers: [{ ...pinTask().askers[0]!, alias: 'proof-layout' }] };
  const stopped = (target: object) => pinTask({ ...named, target: { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9', ...target } });

  it('running', () => {
    expect(askerSentence(pinTask(named), null)).toBe('proof-layout is running and hears of a Done or a comment at once.');
  });

  it('stopped, with the box as it stands', () => {
    expect(askerSentence(stopped({}), true)).toBe('proof-layout is stopped. It is started in the background to read what you did.');
    expect(askerSentence(stopped({}), false)).toBe('proof-layout is stopped. It reads what you did when it next resumes.');
  });

  it('a held wake with sminos’s reason, and no box', () => {
    expect(askerSentence(stopped({ wake: 'held', why: 'its permission mode asks for approval' }), null)).toBe('proof-layout is stopped, and this Mac holds its wake: its permission mode asks for approval. It reads what you did when it is next resumed.');
  });

  it('an ended asker, naming the project’s log', () => {
    expect(askerSentence(pinTask({ target: { state: 'ended' } }), null)).toBe('The conversation that asked has ended, so nobody is told. The task is still yours to close; one line goes to web-console’s log.');
    expect(askerSentence(pinTask({ project_name: null, target: { state: 'ended', project_name: null } }), null)).toContain('one line goes to its project’s log.');
  });

  it('a MAWS-run asker that is gone: the sentence alone where no box is drawn', () => {
    const maws = pinTask({ ...named, target: { state: 'gone', runner: 'maws' } });
    expect(askerSentence(maws, null)).toBe('MAWS runs proof-layout, and it is not running. It reads what you did when it is next opened.');
    expect(askerSentence(maws, false)).toBe('MAWS runs proof-layout, and it is not running. It reads what you did when it is next opened.');
  });

  it('a stopped asker in no project says why it is not woken', () => {
    expect(askerSentence(stopped({ project: null }), null)).toBe('proof-layout is stopped and in no project, so it cannot be woken. It reads what you did when it next resumes.');
  });
});

// The line under an act as the card draws it, today being the outcome's own day
const LINE_NOW = Date.parse('2026-11-27T18:00:00.000Z');
const lineUnder = (task: BoardTask, o: BoardOutcome): string => sentLine(task, o, LINE_NOW);

describe('what was sent, under a person’s act (K13)', () => {
  const task = pinTask({ askers: [{ ...pinTask().askers[0]!, alias: 'importer' }] });
  const sent = { state: 'sent' as const, at: '2026-11-27T16:15:01.000Z', session: AGENT.session, agent: null, project: null, answer: 'sent' };

  it('reads the outcome’s `send`, and says "woken" only where sminos answered the notice’s delivery so', () => {
    expect(lineUnder(task, outcome({ send: { ...sent, how: 'notice', liveOnly: true } }))).toBe('Sent to importer');
    expect(lineUnder(task, outcome({ wake: true, send: { ...sent, how: 'notice', liveOnly: false } }))).toBe('Sent to importer');
    expect(lineUnder(task, outcome({ wake: true, send: { ...sent, how: 'notice', liveOnly: false, answer: 'woken' } }))).toBe('importer was woken for it');
    expect(lineUnder(task, outcome({ wake: true, send: { ...sent, how: 'notice', liveOnly: false, answer: 'woken?' } }))).toBe('Sent to importer');
    expect(lineUnder(task, outcome({ wake: true, send: { ...sent, how: 'notice', liveOnly: false, answer: 'owed' } }))).toBe('A notice to importer was recorded; its delivery was not confirmed then');
  });

  it('names the session the notice went to: the successor a /clear moved the task to, not the asker', () => {
    const successor = '7c1e0000-0000-4000-8000-0000000000c3';
    expect(lineUnder(task, outcome({ send: { ...sent, how: 'notice', liveOnly: true, session: successor } }))).toBe('Sent to session 7c1e0000');
    expect(lineUnder(task, outcome({ wake: true, send: { ...sent, how: 'notice', liveOnly: false, session: successor, answer: 'woken' } }))).toBe('session 7c1e0000 was woken for it');
    expect(lineUnder(task, outcome({ send: { ...sent, how: 'tell', liveOnly: true, agent: 'reviewer' } }))).toBe('Sent to reviewer');
    expect(lineUnder(task, outcome({ send: { state: 'due', since: '2026-11-27T16:15:00.000Z' } }))).toBe('Being sent to importer');
    expect(lineUnder(task, outcome({ send: { state: 'none', at: '2026-11-27T16:15:00.000Z', why: 'no-writer' } }))).toBe('Nothing could be sent; importer reads it at its next start');
  });

  it('with nothing sent: at its next start, shown at a start, or a line to the log of an ended asker', () => {
    expect(lineUnder(task, outcome())).toBe('importer reads it at its next start');
    expect(lineUnder(task, outcome({ shown: { at: '2026-11-27T17:00:00.000Z', session: AGENT.session } }))).toBe('Shown to importer at its start');
    expect(lineUnder(task, outcome({ endedLine: '2026-11-27T16:15:01.000Z' }))).toBe('One line was written to the log of the project the conversation ended in');
  });

  it('a start that showed it names the session it showed it to: the successor a /clear moved the task to, the alias only for the asker', () => {
    expect(lineUnder(task, outcome({ shown: { at: '2026-11-27T17:00:00.000Z', session: '7c1e0000-0000-4000-8000-0000000000c3' } }))).toBe('Shown to session 7c1e0000 at its start');
  });

  it('a sending that resolved to `none` still says what else the outcome records: the ended line, or the start that showed it', () => {
    const none = { state: 'none' as const, at: '2026-11-27T16:16:00.000Z', why: 'not-addressable' as const };
    expect(lineUnder(task, outcome({ send: none, endedLine: '2026-11-27T16:16:01.000Z' }))).toBe('One line was written to the log of the project the conversation ended in');
    expect(lineUnder(task, outcome({ send: none, shown: { at: '2026-11-27T17:00:00.000Z', session: AGENT.session } }))).toBe('Shown to importer at its start');
  });
});

// The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9, K68 to K72): a sent
// notice's line asks the outcome's `delivery` first; every outcome with none is drawn as before, word for word
describe('what became of the notice, under a person’s act (B10: K68 to K72)', () => {
  const task = pinTask({ askers: [{ ...pinTask().askers[0]!, alias: 'importer' }] });
  const notice = { state: 'sent' as const, how: 'notice' as const, at: '2026-11-27T16:15:01.000Z', session: AGENT.session, agent: null, liveOnly: true, project: null, answer: 'owed' };
  const AT = '2026-11-27T16:40:00.000Z';
  const delivered = (state: NonNullable<BoardOutcome['delivery']>['state'], at: string | null = AT, answer: string | null = 'sent') => outcome({ send: notice, delivery: { state, at, answer } });
  const shown = { at: '2026-11-27T17:00:00.000Z', session: AGENT.session };

  it('says each state the reader gives: delivered and woken at the receipt’s time, waiting, not delivered, and no longer waiting', () => {
    const clock = formatClock(Date.parse(AT));
    expect(lineUnder(task, delivered('delivered'))).toBe(`Delivered to importer at ${clock}`);
    expect(lineUnder(task, delivered('delivered', AT, 'sent?')), 'a push sminos could not confirm is delivered').toBe(`Delivered to importer at ${clock}`);
    expect(lineUnder(task, delivered('woken', AT, 'woken'))).toBe(`importer was woken for it at ${clock}`);
    expect(lineUnder(task, delivered('owed', null, 'owed'))).toBe('A notice to importer is waiting to be delivered');
    expect(lineUnder(task, delivered('not-delivered', AT, 'recorded'))).toBe('Not delivered to importer; it reads it at its next start');
    expect(lineUnder(task, delivered('unknown', null, null))).toBe('A notice to importer is no longer waiting; what became of it was not recorded');
  });

  it('says the start that showed the act where the notice was not delivered and a start has shown it, and only there', () => {
    expect(lineUnder(task, { ...delivered('not-delivered', AT, 'recorded'), shown })).toBe('Shown to importer at its start');
    expect(lineUnder(task, { ...delivered('not-delivered', AT, 'recorded'), shown: { ...shown, session: '7c1e0000-0000-4000-8000-0000000000c3' } })).toBe('Shown to session 7c1e0000 at its start');
    expect(lineUnder(task, { ...delivered('delivered'), shown })).toBe(`Delivered to importer at ${formatClock(Date.parse(AT))}`);
    expect(lineUnder(task, { ...delivered('owed', null, 'owed'), shown })).toBe('A notice to importer is waiting to be delivered');
  });

  it('draws a time of another day with its day, as the history does, and names the session the notice went to', () => {
    const yesterday = '2026-11-26T16:40:00.000Z';
    expect(lineUnder(task, delivered('delivered', yesterday))).toBe(`Delivered to importer at ${formatDayTime(Date.parse(yesterday))}`);
    const successor = '7c1e0000-0000-4000-8000-0000000000c3';
    expect(lineUnder(task, outcome({ send: { ...notice, session: successor }, delivery: { state: 'woken', at: AT, answer: 'woken' } }))).toBe(`session 7c1e0000 was woken for it at ${formatClock(Date.parse(AT))}`);
  });

  it('draws every outcome with no `delivery` as before, word for word: a sending’s each answer, a `tell`, a due sending, nothing sent', () => {
    const before: [BoardOutcome, string][] = [
      [outcome({ send: { ...notice, answer: 'sent' } }), 'Sent to importer'],
      [outcome({ send: { ...notice, answer: 'woken' } }), 'importer was woken for it'],
      [outcome({ send: { ...notice, answer: 'woken?' } }), 'Sent to importer'],
      [outcome({ send: { ...notice, answer: 'recorded' } }), 'Sent to importer'],
      [outcome({ send: notice }), 'A notice to importer was recorded; its delivery was not confirmed then'],
      [outcome({ send: notice, delivery: null }), 'A notice to importer was recorded; its delivery was not confirmed then'],
      [outcome({ send: notice, shown }), 'A notice to importer was recorded; its delivery was not confirmed then'],
      [outcome({ send: { ...notice, how: 'tell', agent: 'reviewer' } }), 'Sent to reviewer'],
      [outcome({ send: { state: 'due', since: '2026-11-27T16:15:00.000Z' } }), 'Being sent to importer'],
      [outcome(), 'importer reads it at its next start'],
      [outcome({ shown }), 'Shown to importer at its start'],
    ];
    for (const [o, line] of before) expect(lineUnder(task, o), JSON.stringify(o.send)).toBe(line);
  });

  it('never reads a `delivery` beside a sending that is no notice: a `tell`, a due sending, nothing sent', () => {
    const judged = { state: 'delivered' as const, at: AT, answer: 'sent' };
    expect(lineUnder(task, outcome({ send: { ...notice, how: 'tell', agent: 'reviewer', answer: 'queued' }, delivery: judged }))).toBe('Sent to reviewer');
    expect(lineUnder(task, outcome({ send: { state: 'due', since: '2026-11-27T16:15:00.000Z' }, delivery: judged }))).toBe('Being sent to importer');
    expect(lineUnder(task, outcome({ delivery: judged }))).toBe('importer reads it at its next start');
  });
});

describe('the history and what closed the task (K7, K11, K14)', () => {
  const comments = [
    { n: 1, seq: 4, by: 'human' as const, at: '2026-11-27T16:10:00.000Z', text: 'which account?', outcome: 't1.1' },
    { n: 2, seq: 6, by: AGENT, at: '2026-11-27T16:20:00.000Z', text: 'the Work one', outcome: null },
  ];

  it('orders agents’ comments and the person’s acts by seq, marking an agent’s comment after the viewing’s start new', () => {
    const task = pinTask({ comments, outcomes: [outcome({ key: 't1.1', seq: 4, kind: 'comment', text: 'which account?' }), outcome({ key: 't1.2', seq: 5, kind: 'done', text: 'done it' })], state: 'open', closed: null });
    expect(historyOf(task, 5).map((entry) => [entry.kind, entry.seq, entry.text, entry.kind === 'agent' ? entry.isNew : entry.kind === 'person' ? entry.outcome?.key : null])).toEqual([
      ['person', 4, 'which account?', 't1.1'],
      ['person', 5, 'done it', 't1.2'],
      ['agent', 6, 'the Work one', true],
    ]);
    expect(historyOf(task, 6).find((entry) => entry.kind === 'agent')).toMatchObject({ isNew: false, who: 'importer' });
  });

  it('draws an act that waited at the time it was pressed, in the history and the closing, its place still by seq (H8’s T7)', () => {
    const press = { at: '2026-11-27T15:00:00.000Z' }; // before the agent's comment, which the door took first
    const answered = { ...comments[0]!, n: 3, seq: 7, at: '2026-11-27T16:30:00.000Z', press };
    const open = pinTask({ comments: [comments[1]!, answered], outcomes: [outcome({ key: 't1.1', seq: 7, kind: 'comment', text: 'which account?', at: answered.at, press })], state: 'open', closed: null });
    expect(historyOf(open, 0).map((entry) => [entry.seq, entry.at])).toEqual([[6, '2026-11-27T16:20:00.000Z'], [7, press.at]]);
    const closed = { how: 'done' as const, seq: 8, at: '2026-11-27T16:40:00.000Z', text: 'logged in', press };
    expect(closingOf(pinTask({ state: 'done', closed }))).toMatchObject({ at: press.at });
    const reopened = pinTask({ reopens: [{ seq: 9, at: '2026-11-27T16:50:00.000Z', text: '', press, was: { how: 'withdrawn', seq: 8, at: closed.at, text: '' } }] });
    expect(historyOf(reopened, 0, 12).map((entry) => [entry.seq, entry.at])).toEqual([[8, closed.at], [9, press.at]]);
  });

  it('gives an agent’s comment its linked copies only where the card draws them (B9’s N17)', () => {
    const LOG = { path: 'run.log', id: 'a'.repeat(64), kind: 'text/plain' as const, bytes: 12, at: '2026-12-06T14:02:00.000Z' };
    const task = pinTask({ comments: [{ ...comments[1]!, links: [LOG] }], outcomes: [], state: 'open', closed: null });
    expect(historyOf(task, 0, 11, false, true).find((entry) => entry.kind === 'agent')).toMatchObject({ links: [LOG] });
    expect(historyOf(task, 0, 11).find((entry) => entry.kind === 'agent')).toMatchObject({ links: [] });
  });

  it('leaves the act that closed the task to the closing, and reads a withdrawal with its reason', () => {
    const done = pinTask({ state: 'done', outcomes: [outcome()], closed: { how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'logged in' } });
    expect(historyOf(done, 0)).toEqual([]);
    expect(closingOf(done)).toMatchObject({ how: 'done', text: 'logged in', outcome: { key: 't1.1' } });
    const withdrawn = pinTask({ state: 'withdrawn', closed: { how: 'withdrawn', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'not needed' } });
    expect(closingOf(withdrawn)).toMatchObject({ how: 'withdrawn', text: 'not needed', outcome: null });
    expect(closingOf(pinTask())).toBeNull();
  });

  it('draws the human\u2019s reopens where the read\u2019s set allows (B6\u2019s K27, W18): a reopen after the closing it undid, a withdrawal from its record', () => {
    const t3 = pinTask({}, 't3'); // the pin's: withdrawn by its session, then reopened by the human
    expect(historyOf(t3, 3, 6)).toEqual([
      { kind: 'withdrawn', seq: 4, at: '2026-11-27T16:05:00.000Z', text: 'not needed after all' },
      { kind: 'person', seq: 5, at: '2026-11-27T16:10:00.000Z', act: 'reopen', text: 'it is needed after all', outcome: null },
    ]);
    // a done reopened: its outcome is in the history, no longer the closing, and the reopen after it; no second record of the done
    const done = outcome({ key: 't1.1', seq: 4, kind: 'done', text: 'logged in' });
    const reopenedDone = pinTask({ outcomes: [done], comments: [], reopens: [{ seq: 5, at: '2026-11-27T16:25:00.000Z', text: '', was: { how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'logged in' } }] });
    expect(historyOf(reopenedDone, 0, 6).map((entry) => [entry.kind, entry.seq, entry.kind === 'person' ? entry.act : null, entry.text])).toEqual([
      ['person', 4, 'done', 'logged in'],
      ['person', 5, 'reopen', ''],
    ]);
    // reopened and closed again: the reopen stays in the history, the new closing is the closing's
    const again = { ...reopenedDone, state: 'done' as const, outcomes: [done, outcome({ key: 't1.2', seq: 6, kind: 'done', text: 'really done' })], closed: { how: 'done' as const, seq: 6, at: '2026-11-27T16:30:00.000Z', text: 'really done' } };
    expect(historyOf(again, 0, 6).map((entry) => entry.seq)).toEqual([4, 5]);
    // over an older sminos, or a read that printed no set, nothing of a reopen is drawn, whatever the task carries
    expect(historyOf(t3, 3, 5)).toEqual([]);
    expect(historyOf(t3, 3)).toEqual([]);
  });

  it('lists the closed tasks newest first', () => {
    const closed = (id: string, seq: number) => pinTask({ id, state: 'done', closed: { how: 'done', seq, at: '2026-11-27T16:15:00.000Z', text: '' } });
    expect(closedOrder([closed('t2', 5), closed('t8', 9), closed('t6', 7)]).map((task) => task.id)).toEqual(['t8', 't6', 't2']);
  });
});

describe('days and times, in the one display locale', () => {
  const now = new Date(2026, 10, 28, 15, 0).getTime();

  it('a due date, in the warning tone once its day has passed', () => {
    expect(dueOf(null, now)).toBeNull();
    expect(dueOf('2026-11-21', now)).toEqual({ text: `due ${formatShortDate(new Date(2026, 10, 21).getTime(), now)}`, over: true });
    expect(dueOf('2026-11-28', now)).toMatchObject({ over: false });
    expect(dueOf('2027-01-05', now)).toEqual({ text: `due ${formatShortDate(new Date(2027, 0, 5).getTime(), now)}`, over: false });
  });

  it('an event today by its clock time, and on another day by its day', () => {
    const today = new Date(2026, 10, 28, 14, 20).toISOString();
    const earlier = new Date(2026, 10, 26, 9, 12).toISOString();
    expect(whenOf(today, now)).toBe(`today ${formatClock(Date.parse(today))}`);
    expect(whenOf(earlier, now)).toBe(formatDayTime(Date.parse(earlier)));
    expect(dayOf(today, now)).toBe('today');
    expect(dayOf(earlier, now)).toBe(formatShortDate(Date.parse(earlier), now));
  });
});

// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, K45, K47 to K49).
describe('a deferral (B8)', () => {
  const now = new Date(2026, 11, 4, 15, 0).getTime(); // a Friday
  const deferral = (until: string | null) => ({ seq: 7, at: '2026-11-27T16:20:00.000Z', until, text: 'after the release', outcome: 't1.1' });

  it('the menu’s days, from the surface’s clock: tomorrow, and the first Monday after today, a Monday’s the Monday a week on', () => {
    expect(deferDays(now)).toEqual({ tomorrow: '2026-12-05', nextWeek: '2026-12-07' });
    expect(deferDays(new Date(2026, 11, 7, 9, 0).getTime()), 'a Monday').toEqual({ tomorrow: '2026-12-08', nextWeek: '2026-12-14' });
    expect(deferDays(new Date(2026, 11, 6, 23, 59).getTime()), 'a Sunday').toEqual({ tomorrow: '2026-12-07', nextWeek: '2026-12-07' });
    expect(deferDays(new Date(2026, 11, 31, 0, 0).getTime()), 'across a year').toEqual({ tomorrow: '2027-01-01', nextWeek: '2027-01-04' });
  });

  it('a day by its weekday, as the menu and the card name it, its year where it is not this one’s; a row’s by its short date', () => {
    expect(weekdayOf('2026-12-05', now)).toBe('Sat, Dec 5');
    expect(weekdayOf('2026-12-10', now)).toBe('Thu, Dec 10');
    expect(weekdayOf('2099-12-10', now)).toBe('Thu, Dec 10, 2099');
    expect(shortDayOf('2026-12-10', now)).toBe(formatShortDate(new Date(2026, 11, 10).getTime(), now));
  });

  it('what a row and a card say of a deferred task, and nothing of one that is not', () => {
    expect(laterDay(pinTask({ deferred: deferral('2026-12-10') }), now)).toEqual({ row: `until ${formatShortDate(new Date(2026, 11, 10).getTime(), now)}`, card: 'Deferred until Thu, Dec 10' });
    expect(laterDay(pinTask({ deferred: deferral(null) }), now)).toEqual({ row: 'no date', card: 'Deferred, no date' });
    expect(laterDay(pinTask({ deferred: null }), now)).toBeNull();
    expect(laterDay(pinTask({ deferred: undefined }), now)).toBeNull();
  });

  it('the history draws each deferral by the outcome that told of it, with its day and its note (K49), and no other comment’s outcome', () => {
    const told = outcome({ key: 't1.1', seq: 4, kind: 'comment', text: 'after the release', form: 4, deferred: { until: '2099-12-10' } });
    const again = outcome({ key: 't1.2', seq: 6, kind: 'comment', text: '', form: 4, deferred: { until: null } });
    const plain = outcome({ key: 't1.3', seq: 8, kind: 'comment', text: 'a comment whose entry is gone' });
    const task = pinTask({ comments: [], outcomes: [told, again, plain], deferred: deferral(null) });
    expect(historyOf(task, 0)).toEqual([
      { kind: 'deferred', seq: 4, at: told.at, until: '2099-12-10', text: 'after the release', outcome: told },
      { kind: 'deferred', seq: 6, at: again.at, until: null, text: '', outcome: again },
    ]);
    // an outcome whose deferral the service dropped (a reader under the set's version 8; L14) is drawn nowhere, as before
    expect(historyOf(pinTask({ comments: [], outcomes: [{ ...told, deferred: undefined }, { ...again, deferred: null }] }), 0)).toEqual([]);
  });
});

describe('who closed a task (B8, M6; L38, K54 to K56, K59)', () => {
  const RELAY: BoardCloser = { thread: '7d000000-0000-4000-8000-0000000000b2', session: '5eed0000-0000-4000-8000-0000000000a2', alias: 'relay-fix', project: '1c0de000-0000-5000-8000-0000000000aa' };
  const OWN: BoardCloser = { thread: '7d000000-0000-4000-8000-0000000000b1', session: '5eed0000-0000-4000-8000-0000000000a1', alias: 'alpha', project: null };
  const NAMELESS: BoardCloser = { ...RELAY, alias: null };
  const at = (minute: number) => `2026-11-27T16:${String(minute).padStart(2, '0')}:00.000Z`;
  // the pin's t14: another session's done, told by an outcome of form 5 that names it
  const toldDone = outcome({ key: 't1.1', seq: 34, kind: 'done', text: 'ran the migration', form: 5, by: RELAY, at: at(15), revision: 1 });
  const byRelay = pinTask({ state: 'done', comments: [], outcomes: [toldDone], closed: { how: 'done', seq: 34, at: at(15), text: 'ran the migration', by: RELAY } });
  // the pin's t15's first closing: a session's own done, which made no outcome and stands in `closings`
  const ownEntry = { how: 'done' as const, seq: 35, at: at(16), text: 'merged it myself', by: OWN };
  const byItself = pinTask({ state: 'done', comments: [], outcomes: [], closed: { how: 'done', seq: 35, at: at(16), text: 'merged it myself', by: OWN }, closings: [ownEntry] });
  // the pin's t16: the human's dismissal
  const dismissal = { how: 'done' as const, seq: 38, at: at(20), text: 'already merged', dismissed: true as const };
  const dismissed = pinTask({ state: 'done', comments: [], outcomes: [], closed: { how: 'done', seq: 38, at: at(20), text: 'already merged', dismissed: true }, closings: [dismissal] });
  const byYou = pinTask({ state: 'done', comments: [], outcomes: [outcome({ key: 't1.1', seq: 4 })], closed: { how: 'done', seq: 4, at: at(15), text: 'logged in' } });
  // reopened, by the human (B6's reopens, with the closing in `was`) or by a session (a comment; nothing in `reopens`)
  const humanReopen = (task: BoardTask, seq: number): BoardTask => ({ ...task, state: 'open', closed: null, revision: 2, reopens: [{ seq, at: at(40), text: 'not yet', was: task.closed! }] });
  const reopenOutcome = outcome({ key: 't1.2', seq: 50, kind: 'comment', text: '', form: 6, by: { ...OWN, session: '5eed0000-0000-4000-8000-0000000000a3', alias: 'gamma' }, at: at(45), revision: 2, wake: false });
  const sessionReopen = (task: BoardTask, key: string | null): BoardTask => ({
    ...task,
    state: 'open',
    closed: null,
    revision: 2,
    comments: [{ n: 1, seq: 50, by: { session: '5eed0000-0000-4000-8000-0000000000a3', alias: 'gamma', agent: null }, at: at(45), text: 'the migration did not run', outcome: key }],
    outcomes: key === null ? task.outcomes : [...task.outcomes, reopenOutcome],
  });

  it('closerOf: a session by its alias, else "session" and the first eight of its id; a dismissal; the person where neither is there', () => {
    expect(closerOf({ by: RELAY })).toEqual({ who: 'session', name: 'relay-fix', session: RELAY.session });
    expect(closerOf({ by: NAMELESS })).toEqual({ who: 'session', name: 'session 5eed0000', session: RELAY.session });
    expect(closerOf({ dismissed: true })).toEqual({ who: 'dismissed' });
    expect(closerOf({ dismissed: true, by: RELAY })).toEqual({ who: 'dismissed' });
    expect(closerOf({})).toEqual({ who: 'person' });
    expect(closerOf({ dismissed: false })).toEqual({ who: 'person' });
  });

  it('what a Closed row and a closing say (K54): "Done by" the name, "Dismissed", "Done by you", and the other closings as before', () => {
    expect(closedHowOf(byRelay.closed!)).toBe('Done by relay-fix');
    expect(closedHowOf({ how: 'done', by: NAMELESS })).toBe('Done by session 5eed0000');
    expect(closedHowOf(byItself.closed!)).toBe('Done by alpha');
    expect(closedHowOf(dismissed.closed!)).toBe('Dismissed');
    expect(closedHowOf(byYou.closed!)).toBe('Done by you');
    expect(closedHowOf({ how: 'declined' })).toBe('Declined by you');
    expect(closedHowOf({ how: 'withdrawn' })).toBe('Withdrawn by its session');
  });

  it('closingOf names the closer of a done, with the outcome that told of another session’s, and none for a session’s own or a dismissal', () => {
    expect(closingOf(byRelay)).toMatchObject({ how: 'done', text: 'ran the migration', closer: { who: 'session', name: 'relay-fix' }, outcome: { key: 't1.1' } });
    expect(closingOf(byItself)).toMatchObject({ how: 'done', closer: { who: 'session', name: 'alpha' }, outcome: null });
    expect(closingOf(dismissed)).toMatchObject({ how: 'done', text: 'already merged', closer: { who: 'dismissed' }, outcome: null });
    expect(closingOf(byYou)).toMatchObject({ closer: { who: 'person' }, outcome: { key: 't1.1' } });
    // the closing that stands is the closing's, not the history's: nothing of it twice
    expect(historyOf(byRelay, 0)).toEqual([]);
    expect(historyOf(byItself, 0)).toEqual([]);
    expect(historyOf(dismissed, 0)).toEqual([]);
  });

  it('a closing a reopen undid is one entry of the history (K56), by the human’s reopen or by a session’s, told or not', () => {
    const relayEntry = { kind: 'closed', seq: 34, at: at(15), closer: { who: 'session', name: 'relay-fix', session: RELAY.session }, text: 'ran the migration', outcome: toldDone, files: [] };
    const ownClosed = { kind: 'closed', seq: 35, at: at(16), closer: { who: 'session', name: 'alpha', session: OWN.session }, text: 'merged it myself', outcome: null, files: [] };
    const dismissedEntry = { kind: 'closed', seq: 38, at: at(20), closer: { who: 'dismissed' }, text: 'already merged', outcome: null, files: [] };
    // the human's reopen: the closing, then the reopen; nothing read from `was`
    expect(historyOf(humanReopen(byRelay, 40), 0, 9)).toEqual([relayEntry, { kind: 'person', seq: 40, at: at(40), act: 'reopen', text: 'not yet', outcome: null }]);
    expect(historyOf(humanReopen(byItself, 40), 0, 9)).toEqual([ownClosed, { kind: 'person', seq: 40, at: at(40), act: 'reopen', text: 'not yet', outcome: null }]);
    expect(historyOf(humanReopen(dismissed, 40), 0, 9)).toEqual([dismissedEntry, { kind: 'person', seq: 40, at: at(40), act: 'reopen', text: 'not yet', outcome: null }]);
    // a session's reopen: the closing, then that session's comment, carrying its outcome where it was told (K59)
    const gamma = { kind: 'agent', seq: 50, at: at(45), who: 'gamma', session: '5eed0000-0000-4000-8000-0000000000a3', text: 'the migration did not run', isNew: true, files: [], links: [] };
    expect(historyOf(sessionReopen(byRelay, 't1.2'), 0, 9)).toEqual([relayEntry, { ...gamma, outcome: reopenOutcome }]);
    expect(historyOf(sessionReopen(dismissed, 't1.2'), 0, 9)).toEqual([dismissedEntry, { ...gamma, outcome: reopenOutcome }]);
    // a reopen of the session's own task tells nobody: its comment names no outcome, and carries none
    expect(historyOf(sessionReopen(byItself, null), 0, 9)).toEqual([ownClosed, { ...gamma, outcome: null }]);
    // through a reader that gives no `set` the closings are drawn all the same: they are facts of a step no reader judges (L35)
    expect(historyOf(sessionReopen(dismissed, 't1.2'), 0)).toEqual([dismissedEntry, { ...gamma, outcome: reopenOutcome }]);
  });

  it('closed again after a reopen: each closing once, the one that stands the closing’s, the others the history’s', () => {
    const reopened = sessionReopen(byItself, null);
    const again = { ...dismissal, seq: 52 };
    const closedAgain = { ...reopened, state: 'done' as const, revision: 2, closed: again, closings: [ownEntry, again] };
    expect(historyOf(closedAgain, 0, 9).map((entry) => [entry.kind, entry.seq])).toEqual([
      ['closed', 35],
      ['agent', 50],
    ]);
    expect(closingOf(closedAgain)).toMatchObject({ closer: { who: 'dismissed' } });
  });

  it('the person’s own done a reopen undid stays the person’s act, as before; an agent’s comment that names no outcome carries none', () => {
    const reopened = humanReopen(byYou, 40);
    expect(historyOf(reopened, 0, 9).map((entry) => (entry.kind === 'person' ? [entry.kind, entry.act] : [entry.kind]))).toEqual([
      ['person', 'done'],
      ['person', 'reopen'],
    ]);
  });
});

it('holds a note to the door’s length in code points, never cutting a pair', () => {
  expect(cutTo('ab😀c', 3)).toBe('ab😀');
  expect(cutTo('abc', 5)).toBe('abc');
});
