// RW6: a window's mirror of main's messages: which line stands, and what the records say of a session's stored draft.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Intent } from '@shared/ipc/schema/intent';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { draftDoubted, draftGone, draftStored, followIntents, holdsInPart, intentOf, intentsListed, linesOf, pressHere, recordOfDraft, resetIntents, standLine, useIntents } from './intents';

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

  // the defect: a window that follows twice (a remount) has a message back that ended while only the second one listened
  it('a list asked for by a follower that has stopped changes nothing', async () => {
    add(1);
    const late = { ...fake.intents.intents.get(id(1))! };
    let answer!: (value: unknown) => void;
    const slow = { ...fake.client, invoke: (name: string) => (name === 'intent.list' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ ok: true })) } as unknown as typeof fake.client;
    followIntents(slow)();
    off = followIntents(fake.client);
    await settled();
    fake.event('intent.gone', { id: id(1) });
    answer({ ok: true, value: { intents: [late] } });
    await settled();
    expect(useIntents.getState().intents.size).toBe(0);
  });

  it('a reload snapshot cannot put the files back after a newer event confirmed the upload', async () => {
    const doc = { from: 'content', content: 'read', options: { origin: 'reply' } };
    add(1, { stands: 'out', text: 'read', doc: { ...doc, content: [{ type: 'document' }, { type: 'text', text: 'read' }] } });
    off = followIntents(fake.client);
    fake.intents.set(id(1), { asking: true });
    fake.intents.set(id(1), { asking: false, stands: 'not-sent', less: true, doc });
    await settled();
    expect(intentOf(id(1))).toMatchObject({ stands: 'not-sent', less: true, doc });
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

  // the defect: a save that never lands lets go of the version still on the disk, which a box then takes for a draft; and
  // a late answer about one version lets go of the next
  it('names its version until the store has answered that that very one is gone', async () => {
    add(1, { draft: 'v1' });
    draftDoubted(fake.client, TO, 'v2');
    draftGone(fake.client, TO, 'v0');
    expect(recordOfDraft(TO, 'v1')?.id).toBe(id(1));
    draftGone(fake.client, TO, 'v1');
    expect(recordOfDraft(TO, 'v1')).toBeNull();
    await settled();
    expect(fake.intents.intents.get(id(1))!.draft).toBeNull();
    expect(fake.invoked('intent.words')).toEqual([{ id: id(1), of: 'v1', stored: false }, { id: id(1), of: 'v1', draft: null }]);
  });

  // the defect: a quit does not ask although the store never kept the words, or not all of their files
  it('says it is stored only for the version the store answered, whole', () => {
    add(1, { draft: 'v1' });
    draftStored(fake.client, TO, 'v0');
    expect(fake.invoked('intent.words')).toEqual([]);
    draftStored(fake.client, TO, 'v1');
    expect(fake.invoked('intent.words')).toEqual([{ id: id(1), of: 'v1', stored: true }]);
    add(2, { draft: 'v2' });
    holdsInPart('v2');
    draftStored(fake.client, TO, 'v2');
    expect(fake.invoked('intent.words')).toHaveLength(1);
  });
});
