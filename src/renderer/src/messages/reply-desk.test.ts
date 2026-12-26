// The replies being written: a press whose answer was lost is the same press when it is made again.
import { expect, it, vi } from 'vitest';
import type { MessageReplied, MessageReply } from '@shared/messages/model';
import { createReplyDesk } from './reply-desk';

it('sends the same words again under the same key, and other words under another', async () => {
  const answers: (MessageReplied | 'unsure')[] = ['unsure', 'unsure', { ok: false, why: 'This session has ended.' }];
  const post = vi.fn(async (_: MessageReply) => answers.shift()!);
  const sent = vi.fn();
  const desk = createReplyDesk(post, sent);
  desk.begin('7');
  desk.write('7', 'Ship it');
  for (const words of ['Ship it', 'Ship it', 'Ship it now']) {
    desk.write('7', words);
    desk.send('7');
    await vi.waitFor(() => expect(desk.draft('7')?.sending).toBe(false));
  }
  const keys = post.mock.calls.map(([{ key }]) => key);
  expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(desk.draft('7')).toMatchObject({ text: 'Ship it now', trouble: { why: 'This session has ended.' } }); // and the words are kept
  expect(sent).not.toHaveBeenCalled();
});
