// RW6: a window's mirror of main's messages: which line stands, and what the records say of a session's stored draft.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Intent } from '@shared/ipc/schema/intent';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { draftKept, draftSaving, followIntents, holdsInPart, intentOf, intentsListed, linesOf, pressHere, recordOfDraft, resetIntents, standLine, useIntents } from './intents';

const TO = 'm/s-1';
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const lines = () => linesOf(useIntents.getState(), TO).map((line) => line.id);
let fake: FakeClient;
let off: () => void;
const settled = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => {
  vi.useFakeTimers();
  resetIntents();
  fake = fakeClient();
});
afterEach(() => {
  off?.();
  vi.useRealTimers();
});
const add = (n: number, over: Partial<Intent> = {}) => fake.intents.add({ id: id(n), to: TO, pressedAt: Date.now(), ...over });

describe('which lines stand', () => {
  // the defect: another window's ordinary send flashes a line here
  it('another window’s message has none in its first 300 ms, and none ever where it landed by then', async () => {
    off = followIntents(fake.client);
    await settled();
    add(1);
    add(2);
    await vi.advanceTimersByTimeAsync(299);
    fake.intents.set(id(1), { stands: 'landed' });
    expect(lines()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(lines()).toEqual([id(2)]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(lines()).toEqual([id(2)]);
  });

  // the defect: words the box still holds stand twice
  it('this window’s own press has none until its box gives the words up', async () => {
    off = followIntents(fake.client);
    await settled();
    pressHere(id(1));
    add(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(lines()).toEqual([]);
    standLine(id(1));
    expect(lines()).toEqual([id(1)]);
  });

  // the defect: after a reload or a quit the words of a message on its way are nowhere
  it('one already there as the window loads stands at once, whatever it is, and goes once it is seen', async () => {
    add(1, { stands: 'landed' });
    add(2, { stands: 'unknown' });
    off = followIntents(fake.client);
    await settled();
    expect(lines()).toEqual([id(1), id(2)]);
    fake.intents.set(id(1), { seen: true, draft: 'v' });
    expect(lines()).toEqual([id(2)]);
  });

  // the defect: the list, answered late, brings back a message that ended meanwhile
  it('what an event says while the list is out wins over it', async () => {
    const slow = fakeClient();
    const gone = { ...(add(1), fake.intents.intents.get(id(1))!) };
    let answer!: (value: unknown) => void;
    const client = { ...slow.client, invoke: (name: string) => (name === 'intent.list' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ ok: true })) } as unknown as typeof slow.client;
    off = followIntents(client);
    slow.event('intent.gone', { id: id(1) });
    answer({ ok: true, value: { intents: [gone] } });
    await intentsListed(client);
    expect(useIntents.getState().intents.size).toBe(0);
  });

  // the defect: main leaves a document out of an event that did not change it, and Edit then gives back an empty box
  it('keeps a message’s document through events that leave it out, one heard of before the list included', async () => {
    const doc = { from: 'content', content: 'hello', options: { origin: 'typed' } };
    add(1, { doc });
    off = followIntents(fake.client);
    fake.intents.set(id(1), { stands: 'out' });
    expect(intentOf(id(1))).toMatchObject({ stands: 'out', doc: null });
    await settled();
    expect(intentOf(id(1))).toMatchObject({ stands: 'out', doc });
    fake.intents.set(id(1), { stands: 'unknown' });
    expect(intentOf(id(1))).toMatchObject({ stands: 'unknown', doc });
  });
});

describe('the stored draft a message’s words are', () => {
  beforeEach(async () => {
    off = followIntents(fake.client);
    await settled();
  });

  // the defect: a draft typed over them is taken for the message's words, and is cleared when it lands
  it('names none any more once another version is about to be stored over it', async () => {
    add(1, { draft: 'v1' });
    draftSaving(fake.client, TO, 'v1');
    expect(recordOfDraft(TO, 'v1')?.id).toBe(id(1));
    draftSaving(fake.client, TO, 'v2');
    expect(recordOfDraft(TO, 'v1')).toBeNull(); // at once: a load in the same tick must not hide the new draft
    await settled();
    expect(fake.intents.intents.get(id(1))!.draft).toBeNull();
  });

  // the defect: a quit does not ask although the store never kept the words, or not all of their files
  it('says it is stored only for the version the store answered, whole', () => {
    add(1, { draft: 'v1' });
    draftKept(fake.client, TO, 'v0', true);
    draftKept(fake.client, TO, 'v1', false);
    expect(fake.invoked('intent.words')).toEqual([]);
    draftKept(fake.client, TO, 'v1', true);
    expect(fake.invoked('intent.words')).toEqual([{ id: id(1), stored: true }]);
    add(2, { draft: 'v2' });
    holdsInPart('v2');
    draftKept(fake.client, TO, 'v2', true);
    expect(fake.invoked('intent.words')).toHaveLength(1);
  });

  it('names none once a clear was answered', () => {
    add(1, { draft: 'v1', stands: 'landed' });
    draftKept(fake.client, TO, null, true);
    expect(fake.invoked('intent.words')).toEqual([{ id: id(1), draft: null }]);
  });
});
