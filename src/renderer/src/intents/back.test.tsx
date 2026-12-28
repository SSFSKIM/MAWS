// RW6: a session one of whose messages waited, came back and is not decided yet, seen from outside: on its row, its tab
// and wherever its mark stands. The marks and the places are the product's; main's records are the stand-in's.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { item, record, T0 } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { useTabLabel } from '../main/tab-label';
import { SessionListRow } from '../projects/SessionListRow';
import { SESSION_MARK_WORDS, useSessionMark } from '../shell/SessionMark';
import { selectNeedsYou, useAttention } from '../stores/attention';
import { followIntents } from '../stores/intents';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { placesStore, resetPlaces } from '../triage/places';
import { useListing } from '../triage/use-places';

const S = at('app-s' as AppSessionId);
const ID = '00000000-0000-4000-8000-000000000001';
let fake: FakeClient;
let off: () => void;
beforeEach(() => {
  resetShellStores();
  resetPlaces();
  useSessions.setState({ records: new Map([[S, record(S)]]) });
  fake = fakeClient();
  off = followIntents(fake.client);
});
afterEach(() => {
  off();
  cleanup();
});

const nothing = () => {};
function Seen() {
  const listing = useListing(S)!;
  const tab = useTabLabel({ id: tabId({ kind: 'session', appSessionId: S }), kind: 'session', appSessionId: S, pinned: false } as never);
  const mark = useSessionMark(S);
  return (
    <>
      <SessionListRow listing={listing} place="" selected={false} stop onPress={nothing} onOpen={nothing} onKey={nothing} onDrag={nothing} />
      <p data-testid="tab">{`${tab.glyph?.label} · ${tab.waiting}`}</p>
      <p data-testid="mark">{mark === null ? 'none' : SESSION_MARK_WORDS[mark]}</p>
    </>
  );
}
const seen = () => ({ row: document.querySelector('[data-session-row] [role="img"]')?.getAttribute('aria-label'), tab: screen.getByTestId('tab').textContent, mark: screen.getByTestId('mark').textContent });
const NOT_SENT = { row: 'Message not sent', tab: 'Message not sent · warning', mark: 'Message not sent' };
const counted = () => ({ place: placesStore.getState().of.get(S), needs: selectNeedsYou(useAttention.getState(), useSessions.getState()).length });

// the defect: nothing outside the session says that a message of its came back, or the mark stays once it was decided
it('is marked in words until the person sends, edits or lets go of the message, and is counted nowhere', () => {
  render(<Seen />);
  const [before, count] = [seen(), counted()];
  expect(before.row).toBe('Quiet');
  act(() => fake.intents.add({ id: ID, to: S, stands: 'waits', text: 'hi', machine: 'mini', until: Date.now() + 1_000 }));
  expect(seen(), 'one that waits asks nothing').toEqual(before);
  for (const stands of ['asks', 'not-sent'] as const) {
    act(() => fake.intents.set(ID, { stands, back: true, until: null }));
    expect(seen(), stands).toEqual(NOT_SENT);
  }
  expect(screen.getByRole('row').getAttribute('aria-label')!.split('Message not sent'), 'said once').toHaveLength(2);
  expect(counted().place, 'its place in every list, and what an act on it covers, are as they were').toBe(count.place);
  expect(counted().needs).toBe(count.needs);
  act(() => fake.intents.set(ID, { stands: 'ready', back: false }));
  expect(seen()).toEqual(before);
  act(() => fake.intents.set(ID, { stands: 'not-sent', back: true }));
  act(() => fake.intents.set(ID, { hidden: true })); // dismissed, its draft still to be cleared
  expect(seen()).toEqual(before);
  act(() => fake.intents.set(ID, { hidden: false }));
  act(() => fake.event('intent.gone', { id: ID }));
  expect(seen()).toEqual(before);
});

// the defect: a request that waits for an answer is hidden behind the message
it('gives way to a request of the session’s', () => {
  fake.intents.add({ id: ID, to: S, stands: 'asks', back: true, text: 'hi', machine: 'mini' });
  useAttention.setState({ bySession: new Map([[S, [item(S, 'permission', T0)]]]) });
  render(<Seen />);
  expect(seen()).toMatchObject({ row: 'Needs approval', tab: 'Needs approval · warning' });
  expect(seen().mark).not.toBe('Message not sent');
});
