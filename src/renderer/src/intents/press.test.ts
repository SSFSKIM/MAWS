// RW6: the one way a message leaves a window (./press.ts): who has the words, and when, for each way it can end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LINE_AFTER_MS } from '@shared/intent/words';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { followIntents, intentOf, linesOf, resetIntents, useIntents } from '../stores/intents';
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

  it('one nobody can say about goes to the line, a field’s too', async () => {
    const { answer } = pressed(sends, field);
    await pass(1);
    void fake.fail('session.send', 'no answer', 'timeout');
    await pass(1);
    expect(answer()).toEqual({ line: record()!.id });
    expect(lines()[0]!.stands).toBe('unknown');
  });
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
    await fake.client.invoke('intent.cancel', { id: record()!.id });
    await pass(1_000);
    expect(fake.invoked('session.send')).toEqual([]);
    expect(fake.invoked('intent.end')).toEqual([]);
  });

  // the defect: a Cancel of a message sent again after nobody could say is not heard here, since its record stays
  it('sent again and taken back while its first attempt may have arrived, sends nothing, and says again that nobody can say', async () => {
    fake.intents.add({ id: 'i-1', to: TO, stands: 'unknown', text: 'hi' });
    await fake.client.invoke('intent.again', { id: 'i-1', pressedAt: Date.now() });
    void pressAgain(fake.client, intentOf('i-1')!, async (message) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return message.gone() ? { disposition: 'refused', started: false } : sends(message);
    }, () => {});
    await pass(1);
    await fake.client.invoke('intent.cancel', { id: 'i-1' });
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
    expect(record()).toBeUndefined();
  });

  // the defect: Send again sends the images a second time
  it('whose files went in and whose words did not, leaves the words alone to send again', async () => {
    pressed(async (message) => {
      await message.start();
      message.left(words('only these'));
      const result = await message.send('laneA.send', { appSessionId: TO, text: 'only these' });
      return { disposition: 'refused', started: false, reason: `the words were not sent: ${result.ok ? '' : result.error.message}` };
    });
    await pass(LINE_AFTER_MS);
    void fake.fail('laneA.send', 'busy');
    await pass(1);
    expect(lines()[0]).toMatchObject({ text: 'only these', doc: words('only these').doc, why: 'Not sent: the words were not sent: busy' });
  });
});

describe('two presses', () => {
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
