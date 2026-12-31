// The reply under a session's status beside its project's list: what goes out, and what is kept of it.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../test/support/grant-readers';
import { clearReplies, putBackReply, sendReply, useReply, writeReply } from './reply';

interface Answer { disposition: 'sent' | 'queued' | 'refused' | 'unconfirmed'; started: false; reason?: string; intent?: string }
const sendToSession = vi.hoisted(() => vi.fn<(id: unknown, content: unknown, options: unknown) => Promise<Answer>>());
vi.mock('../session/controls/controls-for', () => ({ sendToSession }));

const A = 'app-1' as AppSessionId;
const reply = () => renderHook(() => useReply(A)).result.current;

beforeEach(() => {
  clearReplies();
  sendToSession.mockReset().mockResolvedValue({ disposition: 'sent', started: false });
});

describe('the reply beside a project’s list', () => {
  it('the one-writer rule: a reply holding the consent sentence goes out reading no grant, as a reply', async () => {
    writeReply(A, `Go on.\n${TYPED_CONSENT}`);
    await act(() => sendReply(A));
    const [id, content, options] = sendToSession.mock.calls[0]!;
    expect([id, options]).toEqual([A, { origin: 'reply' }]);
    expectNoGrantSent(content as string);
  });

  it('clears what was sent, keeps what was refused with why, and sends nothing empty', async () => {
    await act(() => sendReply(A));
    expect(sendToSession).not.toHaveBeenCalled();
    writeReply(A, 'Use the second one');
    sendToSession.mockResolvedValueOnce({ disposition: 'refused', started: false, reason: 'It ended' });
    await act(() => sendReply(A));
    expect(reply()).toEqual({ value: 'Use the second one', sending: false, told: { as: 'failed', text: 'It ended' }, line: null });
    await act(() => sendReply(A));
    expect(reply()).toEqual({ value: '', sending: false, told: { as: 'said', text: 'Sent' }, line: null });
  });

  it('sends once while a send is out, and leaves what was written meanwhile', async () => {
    let answer!: (value: Answer) => void;
    sendToSession.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    writeReply(A, 'one');
    const out = sendReply(A);
    await sendReply(A);
    expect(sendToSession).toHaveBeenCalledTimes(1);
    writeReply(A, 'two');
    await act(async () => {
      answer({ disposition: 'queued', started: false });
      await out;
    });
    expect(reply()).toEqual({ value: 'two', sending: false, told: { as: 'said', text: 'Queued' }, line: null });
  });

  // RW6: past 300 ms the words are their line's, under the field
  it('lets words go whose end is not known yet, and calls them neither sent nor queued', async () => {
    writeReply(A, 'Use the second one');
    sendToSession.mockResolvedValueOnce({ disposition: 'unconfirmed', started: false, intent: 'i-1' });
    await act(() => sendReply(A));
    expect(reply()).toEqual({ value: '', sending: false, told: null, line: 'i-1' });
  });

  // the defect: the words taken back while the next one goes are swept away with it, or it stays in the field, sent
  it('takes out of the field what it sent alone, and not what came back meanwhile', async () => {
    let answer!: (value: Answer) => void;
    sendToSession.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    writeReply(A, 'the next');
    const out = sendReply(A);
    act(() => putBackReply(A, 'taken back'));
    await act(async () => {
      answer({ disposition: 'sent', started: false });
      await out;
    });
    expect(reply().value).toBe('taken back');
  });

  it('puts words taken back from their line before what was typed since', () => {
    writeReply(A, 'and this');
    act(() => putBackReply(A, 'Use the second one'));
    expect(reply().value).toBe('Use the second one\nand this');
  });
});
