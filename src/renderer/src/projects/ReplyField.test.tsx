// A reply from the status over Fleet whose end took longer than its field waits: its line says so until the session has it.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Intent } from '@shared/ipc/schema/intent';
import { at } from '../../../../test/support/machine';
import { applyIntent, standLine } from '../stores/intents';
import { clearReplies, putBackReply } from './reply';
import { ReplyField } from './ReplyField';

const ID = '00000000-0000-4000-8000-000000000001';
const S = at('app-1' as AppSessionId);
vi.mock('./reply-follow', () => ({
  useFollowWhileTyping: () => ({}), useHeldToReply: () => true, useOpenToReply: () => true,
  sendReplyTo: async () => ({ disposition: 'unconfirmed', started: false, intent: ID }),
}));

const stands = (stands: Intent['stands']) => act(() => {
  applyIntent({ id: ID, press: 1, kind: 'message', to: S, text: 'Go on', stands, machine: 'mini', pressedAt: 0, asking: false, seen: false, hidden: false, doc: null, draft: null, messageUuid: null, queueId: null } as unknown as Intent);
  standLine(ID);
});
const field = () => render(<ReplyField id={S} title="Tides" waits={false} />);
const reply = () => userEvent.setup().type(screen.getByRole('textbox'), 'Go on{Enter}');
beforeEach(clearReplies);
afterEach(cleanup);

it('says Sent as its session has it, and nothing of it is on its way any more', async () => {
  field();
  await reply();
  stands('out');
  expect(screen.getByText('Sending…')).toBeTruthy();
  expect(screen.queryByText('Sent')).toBeNull();
  stands('landed');
  expect(screen.queryByText('Sending…')).toBeNull();
  expect(screen.getByText('Sent')).toBeTruthy();
});

it('says so also after another session’s status was looked at, and not of words that came back to the field', async () => {
  const { unmount } = field();
  await reply();
  stands('out');
  unmount();
  field();
  stands('landed');
  expect(screen.getByText('Sent')).toBeTruthy();
  act(() => putBackReply(S, 'An earlier one'));
  expect(screen.queryByText('Sent')).toBeNull();
});
