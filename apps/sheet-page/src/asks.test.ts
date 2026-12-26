// The page's questions asked with the tool before the sheet: what stays on screen as the server's list and an answer's
// outcome come in either order (docs/doperpowers/specs/2026-12-25-other-questions-design.md).
import { describe, expect, it } from 'vitest';
import type { AskAnswered, AskGiven, OpenAsk } from '@shared/sheet/asks';
import { createAsksStore } from './asks';
import { withAsks } from './summaries';

const ask = (id: string, minute = 0): OpenAsk => ({
  id, session: 's1', title: 'Timetable', subagent: null, askedAt: `2026-12-25T10:0${minute}:00.000Z`, waits: false,
  questions: [{ question: 'Colour?', header: 'Colour', options: [{ label: 'Red', description: null, preview: null }, { label: 'Blue', description: null, preview: null }], multiSelect: true }, { question: 'Name?', header: 'Name', options: [], multiSelect: false }],
});
function started() {
  const given: AskGiven[] = [];
  let answer!: (answered: AskAnswered) => Promise<void>;
  const store = createAsksStore({ send: (what) => (given.push(what), new Promise((done) => (answer = (answered) => (done(answered), Promise.resolve())))) });
  store.heard([ask('a'), ask('b', 1)]);
  const standings = () => store.state().map((each) => [each.ask.id, each.standing.is]);
  return { store, given, standings, answer: (answered: AskAnswered) => answer(answered) };
}

describe('the page’s asks', () => {
  it('sends the choices in their order with the typed words, and keeps what was sent until the person goes elsewhere', async () => {
    const { store, given, standings, answer } = started();
    store.draft('a', [{ picks: ['Blue', 'Red'], text: ' or green ' }, { picks: [], text: ' ' }]);
    store.send('a');
    expect(given).toEqual([{ id: 'a', answers: ['Red, Blue, or green', null] }]);
    store.heard([ask('b', 1)]); // the list may come before the answer's own
    expect(standings()).toEqual([['a', 'sending'], ['b', 'open']]);
    await answer({ ok: true });
    expect(standings()).toEqual([['a', 'sent'], ['b', 'open']]);
    store.left(['b']); // another session's page
    expect(standings()).toEqual([['a', 'sent'], ['b', 'open']]);
    store.left(['a', 'b']);
    expect(standings()).toEqual([['b', 'open']]);
  });

  it('lets one answered in its session go, and keeps one the person had written for, to say it was not sent', () => {
    const { store, standings } = started();
    store.draft('b', [{ picks: ['Red'], text: '' }, { picks: [], text: '' }]);
    store.heard([]);
    expect(standings()).toEqual([['b', 'gone']]);
    store.heard([ask('b', 1)]); // its session's bridge was away for a moment
    expect(standings()).toEqual([['b', 'open']]);
    expect(store.state()[0]!.draft[0]!.picks).toEqual(['Red']);
  });

  it('offers an answer again where the session has not confirmed it, and never says one it may have taken was not sent', async () => {
    const { store, standings, answer } = started();
    store.draft('a', [{ picks: ['Red'], text: '' }, { picks: [], text: '' }]);
    store.send('a');
    await answer({ ok: true });
    store.heard([]);
    store.heard([ask('a')]);
    expect(standings()).toEqual([['a', 'unsure']]);
    store.heard([]); // confirmed late
    expect(standings()).toEqual([['a', 'sent']]);
    store.heard([ask('a')]);
    store.send('a');
    await answer({ ok: false, why: 'unsure' });
    expect(standings()).toEqual([['a', 'unsure']]);
    store.send('a');
    await answer({ ok: false, why: 'gone' });
    expect(standings()).toEqual([['a', 'closed-unsure']]);
  });
});

describe('the sessions with their asks counted in', () => {
  const summary = { session: 's0', keeper: 's1', appSessionId: null, title: 'Sheet’s title', live: null, seq: 1, open: 2, queued: 0, pending: 0, hidden: 0, oldestAskedAt: '2026-12-25T10:05:00.000Z', unreadable: false };
  it('counts them on their session’s own line, or on one of their own', () => {
    expect(withAsks([summary], [ask('a')])).toEqual([{ ...summary, live: true, open: 4, oldestAskedAt: '2026-12-25T10:00:00.000Z' }]);
    expect(withAsks([], [ask('a'), ask('b', 1)])).toMatchObject([{ session: 's1', title: 'Timetable', live: true, open: 4, oldestAskedAt: '2026-12-25T10:00:00.000Z' }]);
  });
});
