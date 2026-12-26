// The replies being written: a press whose answer was lost is the same press when it is made again.
import { expect, it, vi } from 'vitest';
import type { MessageReply, ReplyAnswer, ToldMessage } from '@shared/messages/model';
import { createReplyDesk } from './reply-desk';

it('sends the same words again under the same key, and other words under another', async () => {
  const answers: ReplyAnswer[] = ['unsure', { ok: false, why: 'Not connected.', unreached: true }, { ok: false, why: 'This session has ended.' }];
  const post = vi.fn<(asked: MessageReply) => Promise<ReplyAnswer>>(async () => answers.shift()!);
  const sent = vi.fn();
  const desk = createReplyDesk(post, sent);
  desk.begin('7');
  for (const words of ['Ship it', 'Ship it\n', 'Ship it now']) {
    desk.write('7', words);
    desk.send('7');
    await vi.waitFor(() => expect(desk.draft('7')?.sending).toBe(false));
    if (words !== 'Ship it now') expect(desk.draft('7')?.trouble).toBe('unsure'); // the first may have arrived, whatever became of the second
  }
  const keys = post.mock.calls.map(([{ key }]) => key);
  expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(desk.draft('7')).toMatchObject({ text: 'Ship it now', trouble: { why: 'This session has ended.' } }); // and the words are kept
  expect(sent).not.toHaveBeenCalled();
});

it('keeps what was written since, when a list shows the reply whose answer was lost', async () => {
  const post = vi.fn<(asked: MessageReply) => Promise<ReplyAnswer>>(async () => 'unsure');
  const desk = createReplyDesk(post, vi.fn());
  desk.begin('7');
  desk.write('7', 'Ship it');
  desk.send('7');
  await vi.waitFor(() => expect(desk.draft('7')?.trouble).toBe('unsure'));
  desk.write('7', 'Ship it, and tell me when');
  expect(desk.draft('7')?.trouble).toBe('changed');
  desk.arrived([{ id: '7', replies: [{ key: post.mock.calls[0]![0].key, at: '', text: 'Ship it', state: 'sent', why: null }] } as unknown as ToldMessage]);
  expect(desk.draft('7')).toMatchObject({ text: 'Ship it, and tell me when', trouble: null });
});
