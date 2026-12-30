// RW6: the one way a message leaves a window (./press.ts): who has the words, and when, for each way it can end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LINE_AFTER_MS } from '@shared/intent/words';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { followIntents, intentOf, linesOf, resetIntents, useIntents } from '../stores/intents';
import { useMachines } from '../stores/machines';
import { remoteRow } from '../../../../test/support/builders';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { resetLaneAWatches } from '../lane-a/watches';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { sendMessageAgain } from './again';
import { press, pressAgain, type Go, type PressAnswer, type PressInput } from './press';
import type { IntentWords } from './words';

const TO = 'm/s-1' as AppSessionId;
const words = (text: string): IntentWords => ({ text, doc: { from: 'content', content: text, options: { origin: 'reply' } } });
let fake: FakeClient;
let off: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  resetIntents();
  fake = fakeClient();
  off = followIntents(fake.client);
});
afterEach(() => {
  off();
  vi.useRealTimers();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const record = () => [...fake.intents.intents.values()][0];
const lines = () => linesOf(useIntents.getState(), TO);

const sends: Go = async (message) => {
  const result = await message.send('session.send', { appSessionId: TO, content: 'hi' });
  if (!result.ok) throw new Error(result.error.message, { cause: result.error });
  return { disposition: 'sent', started: false };
};
function pressed(go: Go, over: Partial<PressInput> = {}): { answer(): PressAnswer | undefined; back: ReturnType<typeof vi.fn> } {
  const back = vi.fn();
  let answer: PressAnswer | undefined;
  void press(fake.client, { to: TO, words: words('hi'), conversation: 'c-1', draft: null, box: { back }, ...over }, go).then((given) => (answer = given));
  return { answer: () => answer, back };
}
const field = { box: undefined };

describe('a message that ends within 300 ms', () => {
  // the defect: an ordinary send draws a line, or waits for the 300 ms
  it('answers its presser at its end, and never has a line', async () => {
    const { answer } = pressed(sends);
    await pass(100);
    expect(answer()).toBeUndefined();
    void fake.reply('session.send', { messageUuid: 'u' });
    await pass(0);
    expect(answer()).toEqual({ line: null, result: { disposition: 'sent', started: false } });
    await pass(LINE_AFTER_MS);
    expect(lines()).toEqual([]);
  });

  // the defect: the box is empty, the conversation has no row of it yet, and the words are nowhere
  it('whose row is still missing at 300 ms has a line until it comes; one already drawn has none', async () => {
    const shows = (...uuids: string[]) => useTranscriptStore.setState({ entries: { [TO]: { phase: 'live', state: { index: { messages: new Map(uuids.map((uuid) => [uuid, {}])) } } } as never } });
    shows();
    for (const uuid of ['drawn', 'missing']) {
      pressed(sends);
      await pass(1);
      void fake.reply('session.send', { messageUuid: uuid });
      await pass(1);
    }
    shows('drawn');
    await pass(LINE_AFTER_MS);
    expect(lines().map((line) => line.messageUuid)).toEqual(['missing']);
    useTranscriptStore.setState({ entries: {} });
  });

  // the defect: a refusal that sent nothing leaves a record, whose line would hold words the box has too
  it('refused before anything went, leaves the words where they are and no record', async () => {
    const { answer } = pressed(async () => ({ disposition: 'refused', started: false, reason: 'too long' }));
    await pass(1);
    expect(answer()).toEqual({ line: null, result: { disposition: 'refused', started: false, reason: 'too long' } });
    expect(record()).toBeUndefined();
  });

  it('refused by main: a box gives the words to the line at once, a field answers for itself and lets the record go', async () => {
    const box = pressed(sends);
    await pass(1);
    void fake.fail('session.send', 'held elsewhere');
    await pass(1);
    expect(box.answer()).toEqual({ line: record()!.id });
    expect(lines()[0]).toMatchObject({ stands: 'not-sent', why: 'Not sent: held elsewhere' });
    fake.intents.intents.clear();
    resetIntents();
    const own = pressed(sends, field);
    await pass(1);
    void fake.fail('session.send', 'held elsewhere');
    await pass(1);
    expect(own.answer()).toMatchObject({ line: null, result: { disposition: 'refused' }, error: expect.objectContaining({ message: 'held elsewhere' }) });
    expect(record()).toBeUndefined();
  });

  // the defect: "may have arrived" said as a refusal, the words offered for a second send as if nothing had gone
  // the defect: the words of a message its machine can't be reached for stay in the box, and nothing says why
  it('ended by main as it began, for its machine doesn’t answer: a box’s words go to the line, a field says it', async () => {
    const ends = () => fake.intents.set(record()!.id, { stands: 'not-sent', why: 'Not sent: mini doesn’t answer', code: 'offline' });
    const go = vi.fn(sends);
    const box = pressed(go);
    ends();
    await pass(1);
    expect(box.answer()).toEqual({ line: record()!.id });
    expect(lines()[0]).toMatchObject({ stands: 'not-sent' });
    fake.intents.intents.clear();
    resetIntents();
    const own = pressed(go, field);
    ends();
    await pass(1);
    expect(own.answer()).toEqual({ line: null, result: { disposition: 'refused', started: false, reason: 'Not sent: mini doesn’t answer' } });
    expect(record()).toBeUndefined();
    expect(go).not.toHaveBeenCalled();
  });

  it('holds the line for an offline press when begin answers before intent.changed', async () => {
    off();
    const why = 'Not sent: mini doesn’t answer';
    fake = fakeClient({
      'intent.begin': ({ id, to }: { id: string; to: string }) => {
        fake.intents.add({ id, to, ...words('hi') });
        // Main ended it. Only the ready event has reached the window so far.
        fake.intents.intents.set(id, { ...fake.intents.intents.get(id)!, stands: 'not-sent', why, code: 'offline' });
        return { id, joined: false, press: 1, refused: why };
      },
    });
    off = followIntents(fake.client);
    const go = vi.fn(async () => ({ disposition: 'refused' as const, started: false, reason: 'unavailable' }));
    const { answer } = pressed(go);
    await pass(1);
    expect(go).not.toHaveBeenCalled();
    const id = record()!.id;
    expect(answer()).toEqual({ line: id });
    fake.intents.set(id, { stands: 'not-sent', why, code: 'offline', waitable: true });
    expect(lines()).toMatchObject([{ id, why, waitable: true }]);

    const own = pressed(go, field);
    await pass(1);
    expect(own.answer()).toEqual({ line: null, result: { disposition: 'refused', started: false, reason: why } });
    expect([...fake.intents.intents.keys()]).toEqual([id]);
    expect(go).not.toHaveBeenCalled();
  });

  it('one nobody can say about goes to the line, a field’s too', async () => {
    const { answer } = pressed(sends, field);
    await pass(1);
    void fake.fail('session.send', 'no answer', 'timeout');
    await pass(1);
    expect(answer()).toEqual({ line: record()!.id });
    expect(lines()[0]!.stands).toBe('unknown');
  });
});

// the defect: the rows are read once main has answered, when the window may have been given newer ones than the person saw
it('tells main which rows this window had been given as it was pressed, and again at Send again', async () => {
  const there = addressOf(OTHER_MACHINE, 's-1' as AppSessionId);
  useSessions.setState({ listed: new Map([[there, { lane: 'B' } as never]]), listedMachines: new Set([OTHER_MACHINE]) });
  const shows = (uuid: string) => useTranscriptStore.setState({ attached: () => true, entries: { [there]: { phase: 'live', state: { index: { given: new Map([[uuid, '2026-12-28T10:00:00.000Z']]), messages: new Map() } } } } as never });
  shows('first');
  pressed(sends, { to: there });
  shows('second');
  await pass(1);
  void fake.fail('session.send', 'held elsewhere');
  await pass(1);
  await Promise.all([sendMessageAgain(fake.client, intentOf(record()!.id)!), pass(1)]);
  expect([fake.invoked('intent.begin'), fake.invoked('intent.again')]).toMatchObject([[{ rows: ['first'] }], [{ rows: ['second'] }]]);
  useTranscriptStore.setState({ entries: {} });
  useSessions.setState({ listed: new Map(), listedMachines: new Set() });
});

// RW10 G2. The defect: a person's choice to start a session that was stopped is asked where nothing can answer it
it('to a session a person stopped has a line, whoever pressed it, and Resume & send says so once', async () => {
  const one = pressed(sends, field);
  void fake.fail('session.send', 'Not sent: the session was stopped on mini', 'internal', { refusal: 'stopped' });
  await pass(1);
  expect(one.answer()).toEqual({ line: record()!.id });
  expect(lines()[0]).toMatchObject({ stands: 'not-sent', code: 'stopped', why: 'Not sent: the session was stopped on mini' });
  await fake.client.invoke('intent.again', { id: record()!.id, press: 1, pressedAt: Date.now(), conversation: null, rows: null });
  void pressAgain(fake.client, intentOf(record()!.id)!, null, sends, { back: () => {} }, true);
  await pass(1);
  expect(fake.invoked('intent.send')).toMatchObject([{ press: 1 }, { press: 2, resume: true }]);
  expect(fake.invoked('intent.send')[0]).not.toHaveProperty('resume');
});

describe('a message still on its way at 300 ms', () => {
  // the defect: words in two places, or in none, at the change
  it('gives its words to the line in the step in which its presser hears', async () => {
    const stood: number[] = [];
    let answered = false;
    void press(fake.client, { to: TO, words: words('hi'), conversation: null, draft: null }, sends).then(() => {
      answered = true;
      stood.push(lines().length);
    });
    await pass(LINE_AFTER_MS - 1);
    expect([answered, lines().length]).toEqual([false, 0]);
    await pass(1);
    expect(stood).toEqual([1]);
    expect(lines()[0]!.text).toBe('hi');
  });

  // the defect: a failure after the box was emptied, said nowhere
  it('says a failure of what goes first in its line, with a whole sentence', async () => {
    const { back } = pressed(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { disposition: 'refused', started: false, reason: 'the upload failed' };
    });
    await pass(1_001);
    expect(lines()[0]).toMatchObject({ stands: 'not-sent', why: 'Not sent: the upload failed' });
    expect(back).not.toHaveBeenCalled();
  });

  // the defect: a card holds the message while its line says it is being sent
  it('held by a card, its words go back to the box and no line stands', async () => {
    const { back } = pressed(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { disposition: 'held', started: false, reason: 'trust' };
    });
    await pass(1_001);
    expect(back).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([]);
  });

  // the defect: a message taken back is sent all the same when its upload ends
  it('taken back while its files go up, sends nothing', async () => {
    pressed(async (message) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return message.gone() ? { disposition: 'refused', started: false } : sends(message);
    });
    await pass(LINE_AFTER_MS);
    await fake.client.invoke('intent.cancel', { id: record()!.id, press: 1 });
    await pass(1_000);
    expect(fake.invoked('session.send')).toEqual([]);
    expect(fake.invoked('intent.end')).toEqual([]);
  });

  // the defect: a Cancel of a message sent again after nobody could say is not heard here, since its record stays
  it('sent again and taken back while its first attempt may have arrived, sends nothing, and says again that nobody can say', async () => {
    fake.intents.add({ id: 'i-1', to: TO, stands: 'unknown', text: 'hi' });
    await fake.client.invoke('intent.again', { id: 'i-1', press: 1, pressedAt: Date.now(), conversation: null, rows: null });
    void pressAgain(fake.client, intentOf('i-1')!, null, async (message) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return message.gone() ? { disposition: 'refused', started: false } : sends(message);
    }, { back: () => {} });
    await pass(1);
    await fake.client.invoke('intent.cancel', { id: 'i-1', press: 2 });
    await pass(1_000);
    expect(fake.invoked('session.send')).toEqual([]);
    expect(record()).toMatchObject({ stands: 'unknown' });
  });

  // the defect: main has nothing left to do for a message whose files were all of it, and its line stands for ever
  it('of files alone, ends once they are in', async () => {
    pressed(async (message) => {
      expect(await message.start()).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { disposition: 'sent', started: false };
    });
    await pass(1_001);
    expect(record()).toMatchObject({ stands: 'landed' }); // its line goes, and its draft is cleared, as any landed one's
  });

  // the defect: a file whose upload lost its reply is called not sent, and goes a second time unwarned
  it('whose files may have arrived, says so in its line, a field’s too', async () => {
    const { answer } = pressed(async (message) => {
      await message.start();
      return { disposition: 'refused', started: false, reason: 'they may have reached it', unsure: true };
    }, field);
    await pass(1);
    expect(answer()).toEqual({ line: record()!.id });
    expect(lines()[0]).toMatchObject({ stands: 'unknown', why: 'they may have reached it' });
  });

  it('a caption retry cannot take a launch first learned while main answers', async () => {
    const to = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: ['rl2.terminal-media'] }]);
    fake.intents.add({ id: 'one', to, stands: 'not-sent', less: true, ...words('read') });
    try {
      const sent = sendMessageAgain(fake.client, intentOf('one')!);
      useSessions.setState({ listed: new Map([[to, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: to }]]) });
      applyLaneAState(to, laneAState(to, { launch: 'next' }));
      await Promise.all([sent, pass(1)]);
      expect(fake.invoked('laneA.send')).toHaveLength(0);
      expect(fake.invoked('session.send')).toHaveLength(0);
    } finally {
      resetLaneAWatches();
      resetLaneAStore();
      useSessions.setState({ listed: new Map() });
      useMachines.getState().applyRoster([]);
    }
  });

  it.each([false, true])('Send again binds files and remaining captions to the terminal shown before asking main (less: %s)', async (less) => {
    const to = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: ['rl2.terminal-media'] }]);
    useSessions.setState({ listed: new Map([[to, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: to }]]) });
    applyLaneAState(to, laneAState(to));
    const file = { id: 'a', kind: 'image', name: 'x.png', mediaType: 'image/png', bytes: 3, data: 'iVBO', persisted: true };
    fake.intents.add({ id: 'one', to, stands: 'not-sent', less, ...(less ? words('read') : { text: 'x.png', doc: { from: 'box', doc: { type: 'doc', attrs: { attachments: [file] } } } }) });
    try {
      const sent = sendMessageAgain(fake.client, intentOf('one')!);
      applyLaneAState(to, laneAState(to, { launch: 'next' }));
      await Promise.all([sent, pass(1)]);
      if (less) {
        expect(fake.invoked('laneA.media')).toEqual([]);
        expect(fake.invoked('laneA.send')).toMatchObject([{ shown: 'launch-1', text: 'read' }]);
        void fake.reply('laneA.send', { key: null, state: 'refused', code: 'changed', reason: 'the terminal changed' });
      } else {
        expect(fake.invoked('laneA.media')).toMatchObject([{ shown: 'launch-1' }]);
        void fake.reply('laneA.media', { state: 'refused', code: 'changed', message: 'the terminal changed' });
      }
      await pass(1);
    } finally {
      resetLaneAWatches();
      resetLaneAStore();
      useSessions.setState({ listed: new Map() });
      useMachines.getState().applyRoster([]);
    }
  });

  // the defect: Send again sends the images a second time
  it('whose files went in and whose words did not, leaves the words alone to send again', async () => {
    pressed(async (message) => {
      await message.start();
      message.left('only these');
      const result = await message.send('laneA.send', { appSessionId: TO, text: 'only these' });
      return { disposition: 'refused', started: false, reason: `the words were not sent: ${result.ok ? '' : result.error.message}` };
    });
    await pass(LINE_AFTER_MS);
    void fake.fail('laneA.send', 'busy');
    await pass(1);
    expect(lines()[0]).toMatchObject({ text: 'only these', doc: words('only these').doc, why: 'Not sent: the words were not sent: busy' });
  });

  // the defect: its stored draft, which still holds the images, is offered again, or is written over one typed since
  it('and its stored draft stays its record’s, said to be less its files, whether or not the text got as far as main', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'look' }] }], attrs: { attachments: [{ id: 'a', kind: 'image', name: 'x.png' }] } };
    const { answer } = pressed(
      async (message) => {
        await message.start();
        message.left('look');
        return { disposition: 'refused', started: false, reason: 'use the control' };
      },
      { words: { text: 'look', doc: { from: 'box', doc: doc as never } }, draft: { version: 'v1', stored: true } },
    );
    await pass(1);
    expect(answer()).toEqual({ line: record()!.id });
    const left = { ...doc, attrs: { attachments: [] } };
    expect(record()).toMatchObject({ stands: 'not-sent', doc: { from: 'box', doc: left }, draft: 'v1', less: true });
    expect(fake.invoked('session.drafts.set')).toEqual([]);
  });
});

describe('two presses', () => {
  // the defect: a run that waited its turn sends the message that Send again has sent since, a second time
  it('of one message: the first, still waiting its turn, sends nothing once the second has it', async () => {
    let up!: () => void;
    pressed(async () => {
      await new Promise<void>((resolve) => (up = resolve));
      return { disposition: 'refused', started: false };
    });
    const go = vi.fn(sends);
    pressed(go, { words: words('second') });
    await pass(1);
    const { id } = [...fake.intents.intents.values()].find((intent) => intent.text === 'second')!;
    fake.intents.set(id, { stands: 'not-sent' });
    fake.intents.set(id, { stands: 'ready', press: 2 });
    up();
    await pass(1);
    expect(go).not.toHaveBeenCalled();
  });

  // the defect: the second message, whose box came free, overtakes the first, whose files still go up
  it('of one session go to main in the order they were pressed, and of another do not wait', async () => {
    let up!: () => void;
    pressed(async (message) => {
      await new Promise<void>((resolve) => (up = resolve));
      return sends(message);
    });
    pressed(sends, { words: words('second') });
    pressed(sends, { to: 'm/s-2' as AppSessionId });
    await pass(LINE_AFTER_MS);
    expect(fake.invoked('intent.send')).toHaveLength(1);
    up();
    await pass(1);
    expect(fake.invoked('intent.send').map((sent) => intentOf((sent as { id: string }).id)!.text)).toEqual(['hi', 'hi', 'second']);
  });

  // the defect: the same words sent twice from two boxes on one draft
  it('of one stored draft: the second sends nothing, and shows the line', async () => {
    const draft = { version: 'v1', stored: true };
    pressed(sends, { draft });
    const second = pressed(sends, { draft });
    await pass(1);
    expect(second.answer()).toEqual({ line: record()!.id });
    expect(fake.invoked('session.send')).toHaveLength(1);
  });
});
