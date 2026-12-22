// The store's push as the service worker draws it (the Fleet View composite's V3; docs/doperpowers/plans/2026-12-04-
// fleet-view-fv1-fleet-web.md, M5; acceptance 9): the guard takes exactly `StorePush`'s shape, and each notice is one
// notification, its tag and its address by kind; anything else is a plain prompt to open Fleet, with no tag.
import { isStorePush, type StorePush } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { describeStorePush, KINDS_DRAWN, parseStorePush } from './notice';

/** A machine's ref, as the hub names one. */
const REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';

const notice = (kind: string, more: Partial<Extract<StorePush, { store: 'notice' }>> = {}): StorePush => ({
  v: 1,
  store: 'notice',
  machine: REF,
  name: 'studio',
  kind,
  record: 't-1',
  notice: 'notice-0001',
  line: 'Review the migration',
  session: null,
  ...more,
});
/** The private count a hub before 2026-12-22 pushed: read as nothing, so drawn as the plain prompt. */
const COUNT = { v: 1, store: 'private', machine: REF, name: 'studio', kind: 'task', count: 3 };

describe('parseStorePush', () => {
  it('takes each push the hub sends, as Z4’s own guard does', () => {
    for (const push of [notice('task'), notice('question', { record: 'sess-1', session: 'sess-1' }), notice('question', { record: 'sess-1', session: 'keeper-1', notice: 'q7' }), notice('message', { session: 's-1' })]) {
      expect(isStorePush(push), JSON.stringify(push)).toBe(true);
      expect(parseStorePush(push)).toEqual(push);
    }
  });

  it('takes a push that says what waits and whose thread it is from, beside the keys of before (H5, M1)', () => {
    for (const push of [
      notice('message', { session: 's-1', alias: 'release-train', waiting: 5 }),
      notice('message', { session: 's-1', alias: 'release-train' }),
      notice('message', { session: 's-1', alias: 'x'.repeat(64) }),
      notice('task', { waiting: 0 }),
    ]) {
      expect(isStorePush(push), JSON.stringify(push)).toBe(true);
      expect(parseStorePush(push)).toEqual(push);
    }
    const bad: unknown[] = [
      { ...notice('message'), alias: '' },
      { ...notice('message'), alias: 7 },
      { ...notice('message'), alias: 'x'.repeat(65) },
      { ...notice('message'), waiting: -1 },
      { ...notice('message'), waiting: 1.5 },
      { ...notice('message'), waiting: '5' },
    ];
    for (const value of bad) expect(parseStorePush(value), JSON.stringify(value)).toBeNull();
  });

  it('takes nothing with a key it does not know, a key missing, or a field of another type', () => {
    const noSession: Record<string, unknown> = { ...notice('task') };
    delete noSession.session;
    const bad: unknown[] = [
      null,
      'text',
      [],
      { ...notice('task'), extra: 1 },
      noSession,
      { ...notice('task'), v: 2 },
      { ...notice('task'), store: 'private' },
      { ...notice('task'), line: 7 },
      { ...notice('task'), session: 3 },
      { ...notice('task'), machine: '' },
      { ...notice('task'), record: '' },
      COUNT,
      { ...COUNT, store: 'notice' },
    ];
    for (const value of bad) expect(parseStorePush(value), JSON.stringify(value)).toBeNull();
  });
});

describe('describeStorePush', () => {
  it('draws a task’s notice: its line, the Mac’s name, its tag and its address, renotified', () => {
    expect(describeStorePush(notice('task', { record: 'a/b' }))).toEqual({
      title: 'Review the migration',
      options: { body: 'studio', tag: `task/${REF}/a/b`, renotify: true, data: { url: `/machines/${REF}/tasks/a%2Fb` } },
    });
  });

  it('draws a question’s by its record, read as the storage session', () => {
    expect(describeStorePush(notice('question', { record: 'sess-1', session: 'sess-1', line: 'Which way?' }))).toEqual({
      title: 'Which way?',
      options: { body: 'studio', tag: `question/${REF}/sess-1`, renotify: true, data: { url: `/machines/${REF}/s/sess-1` } },
    });
  });

  it('opens a question’s sheet at the question its notice names, and with no `q` for a notice that is no question id (H4, M1)', () => {
    const url = (id: string) => describeStorePush(notice('question', { record: 'sess-1', session: 'keeper-1', notice: id })).options.data.url;
    expect(url('q1')).toBe(`/machines/${REF}/s/sess-1?q=q1`);
    expect(url('q999999999')).toBe(`/machines/${REF}/s/sess-1?q=q999999999`);
    // A key, `q1234567890` among them by its length, is no question id: the sheet opens with no question named.
    for (const id of ['q1234567890', 'notice-0001', 'q0000001']) expect(url(id), id).toBe(`/machines/${REF}/s/sess-1`);
    expect(describeStorePush(notice('question', { record: 'sess-1', session: 'keeper-1', notice: 'q1' })).options.tag).toBe(`question/${REF}/sess-1`);
  });

  it('draws a message’s by its session, so a thread’s newer message replaces its older one', () => {
    expect(describeStorePush(notice('message', { record: 'm-9', session: 's-1' })).options).toEqual({
      body: 'studio',
      tag: `message/${REF}/s-1`,
      renotify: true,
      data: { url: `/machines/${REF}/messages/s-1` },
    });
  });

  it('draws a message’s line over its thread’s alias and the Mac’s name, and the Mac’s name alone where it names none (H5, M1)', () => {
    const push = notice('message', { record: 'm-9', session: 's-1', line: 'Can I push to main?', alias: 'release-train', waiting: 5 });
    expect(describeStorePush(push)).toEqual({
      title: 'Can I push to main?',
      options: { body: 'release-train · studio', tag: `message/${REF}/s-1`, renotify: true, data: { url: `/machines/${REF}/messages/s-1` } },
    });
    expect(describeStorePush(notice('message', { record: 'm-9', session: 's-1', waiting: 5 })).options.body).toBe('studio');
  });

  it('draws what it cannot read as a plain prompt to open Fleet, with no tag', () => {
    expect(describeStorePush(null)).toEqual({ title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } });
  });

  it('draws a notice of a kind it has no place for by its line, opening Fleet, with no tag', () => {
    expect(describeStorePush(notice('prompt'))).toEqual({ title: 'Review the migration', options: { body: 'studio', data: { url: '/' } } });
  });

  it('draws the three kinds V3 names', () => {
    expect(KINDS_DRAWN).toEqual(['task', 'question', 'message']);
  });
});
