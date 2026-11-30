// Board ticket 703 (the owner's ruling of 2026-11-29): the card column's blocked calls. The card and the transcript's
// row are drawn from one store, beside each other where a case needs both, and every press goes through the session's
// own port to a bridge that answers on command (ApproveAndRetry.test.tsx's way), so the two are seen to read one gate.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consentMessage } from '@shared/engine/arrival';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { record, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { resetLaneAStore } from '../stores/lane-a';
import { resetQueueStore, useQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { BLOCKED } from '../transcript/model/copy';
import type { Row } from '../transcript/model/rows';
import { builder, type Builder } from '../transcript/model/test-events';
import type { TranscriptSource } from '../transcript/source/types';
import { registeredActions } from '../transcript/view/registry';
import { renderRow } from '../transcript/view/rows/test-support';
import { accessibleDescription } from '../test-support/accessible-text';
import { BlockedCard } from './BlockedCard';
import { BLOCKED_CARD } from './copy';
import { resetGrantsOut } from './grants';
import { registerBlockedCalls } from './index';

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const engineText = (reason: string) => `${OPENING}${reason}. If you have other tasks that don't depend on this action, continue working on those.`;
const STAND_IN = 'The server-side auto mode classifier judged this action dangerous (it gave no explanation)';
const UUID = '11111111-1111-4111-8111-111111111111' as MessageUuid;

let fake: FakeClient;
let unregister: () => void;
beforeEach(() => {
  resetGrantsOut();
  resetQueueStore();
  resetLaneAStore();
  useSessions.setState({ records: new Map(), engine: new Map(), listed: new Map(), listedMachines: new Set() });
  useTranscriptStore.setState({ entries: {} });
  fake = fakeClient({ 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
  unregister = registerBlockedCalls();
});
afterEach(() => {
  unregister();
  cleanup();
  vi.useRealTimers();
  resetGrantsOut();
  delete (window as { maws?: PreloadBridge }).maws;
});

const ready = (id: AppSessionId) => useSessions.getState().applyStatus({ appSessionId: id, status: status(id) }, TEST_MACHINE);
const flush = () => act(async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
});
async function answer(value: unknown) {
  await act(async () => {
    const answered = fake.reply('session.send', value);
    await vi.advanceTimersByTimeAsync(0);
    await answered;
  });
  await flush();
}

// Each turn: a prompt, its blocked commands, a reply, the turn's end; a closed turn folds as the store folds it.
function blockedTurn(b: Builder, u: string, calls: { id: string; command: string; reason?: string; input?: Record<string, unknown> }[]): void {
  b.turn(u);
  for (const call of calls) {
    b.toolUse(call.id, 'Bash', { command: call.command, ...call.input });
    b.result(call.id, engineText(call.reason ?? STAND_IN), { isError: true, denial: 'automode-blocked' });
  }
  b.text(`msg-${u}`, 0, 'Blocked.');
  b.end([u]);
}
function twoTurns(): Builder {
  const b = builder();
  blockedTurn(b, 'u1', [{ id: 't1', command: 'curl -s https://example.com -o page.html', reason: 'Downloads from the network into the repository' }]);
  blockedTurn(b, 'u2', [{ id: 't2', command: 'rm -rf build\nmake all' }]);
  return b;
}
const later = (b: Builder, name: string): SessionEvent[] => b.events.map((event, i) => ({ ...event, id: `${name}-${i}` }) as SessionEvent);
function grantOf(subject: string): SessionEvent[] {
  const b = builder('2026-09-28T11:00:00.000Z');
  b.emit('turn.started', { userMessageUuid: UUID, origin: 'human' });
  b.emit('user.message', { messageUuid: UUID, content: consentMessage('command', subject), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject }] });
  return later(b, 'grant');
}

async function storeAt(key: string, events: SessionEvent[]) {
  let listener: ((batch: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    key,
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(events),
  };
  await useTranscriptStore.getState().attach(key, source);
  return { key: key as AppSessionId, push: (batch: SessionEvent[]) => act(() => listener?.(batch)) };
}

function card(key: AppSessionId) {
  const view = render(<BlockedCard appSessionId={key} />);
  const region = () => screen.queryByRole('region', { name: BLOCKED_CARD.title });
  const line = (cell: string) => view.container.querySelector<HTMLElement>(`[data-blocked-call="${cell}"]`)!;
  return {
    ...view,
    region,
    order: () => [...view.container.querySelectorAll('[data-blocked-call]')].map((li) => li.getAttribute('data-blocked-call')),
    command: (cell: string) => within(line(cell)).getByRole('button', { name: (name) => name !== BLOCKED.approve }),
    button: (cell: string) => within(line(cell)).getByRole('button', { name: BLOCKED.approve }) as HTMLButtonElement,
    lines: (cell: string) => [...line(cell).querySelectorAll('p')].map((p) => p.textContent),
  };
}
/** The transcript's own row for the cell, as a session's transcript draws it (its turn opened, so the row is drawn). */
function transcriptRow(key: AppSessionId, cell: string) {
  act(() => useTranscriptStore.getState().expandAll(key));
  const row = useTranscriptStore.getState().rows(key).find((candidate) => candidate.id === cell) as Row;
  const drawn = renderRow(row, { storeKey: key, actions: registeredActions() });
  return () => within(drawn.container.querySelector<HTMLElement>(`[data-cell-id="${cell}"]`)!).queryByRole('button', { name: BLOCKED.approve }) as HTMLButtonElement | null;
}

describe('the card column’s blocked calls (board ticket 703)', () => {
  it('two blocks in two folded turns: the card lists both newest first, each command whole, the classifier’s reason where it gave one, and Approve and retry', async () => {
    const store = await storeAt(at('two'), twoTurns().events);
    ready(store.key);
    const view = card(store.key);
    expect(view.region()).not.toBeNull();
    expect(view.order()).toEqual(['cell:t2', 'cell:t1']);
    expect(view.command('cell:t2').textContent, 'a command of two lines, whole').toBe('rm -rf build\nmake all');
    expect(view.command('cell:t1').textContent).toBe('curl -s https://example.com -o page.html');
    expect(view.lines('cell:t1')).toEqual(['Downloads from the network into the repository']);
    expect(view.lines('cell:t2'), 'the stand-in reason says nothing').toEqual([]);
    expect(view.button('cell:t1').disabled).toBe(false);
    expect(within(view.region()!).getByRole('heading').textContent).toBe(`${BLOCKED_CARD.title} 2`);
    expect(within(view.region()!).getByRole('heading', { name: `${BLOCKED_CARD.title} 2 commands` }), 'the count named by what it counts').toBeTruthy();
    expect(accessibleDescription(view.command('cell:t1'))).toBe(BLOCKED_CARD.show);
  });

  it('a press on the card is the transcript’s press: the grant sent once, the transcript’s button closed with the card’s; the record approves the row and it leaves the card', async () => {
    const store = await storeAt(at('press'), twoTurns().events);
    ready(store.key);
    const view = card(store.key);
    const rowButton = transcriptRow(store.key, 'cell:t1');
    vi.useFakeTimers();
    fireEvent.click(view.button('cell:t1'));
    await flush();
    expect((fake.invoked('session.send') as { content: unknown }[]).map((send) => send.content)).toEqual([consentMessage('command', 'curl -s https://example.com -o page.html')]);
    expect(view.button('cell:t1').disabled, 'the card’s button, sending').toBe(true);
    expect(rowButton()!.disabled, 'the transcript’s, the same grant out').toBe(true);
    fireEvent.click(rowButton()!);
    await flush();
    expect(fake.invoked('session.send'), 'no second send from the other place').toHaveLength(1);
    await answer({ disposition: 'sent', messageUuid: UUID, queueId: 'q-1' });
    await store.push(grantOf('curl -s https://example.com -o page.html'));
    expect(view.order(), 'approved: it leaves; the other stays').toEqual(['cell:t2']);
    expect(rowButton(), 'the transcript’s row reads approved: no button').toBeNull();
    expect(within(view.region()!).getByRole('heading').textContent, 'one left: no count').toBe(BLOCKED_CARD.title);
  });

  it('a grant the queue lists for the command greys the card’s button as it greys the row’s', async () => {
    const store = await storeAt(at('queued'), twoTurns().events);
    ready(store.key);
    const view = card(store.key);
    const rowButton = transcriptRow(store.key, 'cell:t1');
    act(() => useQueueStore.setState((s) => ({ bySession: new Map(s.bySession).set(store.key, { entries: [{ queueId: 'q-1', appSessionId: store.key, content: consentMessage('command', 'curl -s https://example.com -o page.html'), createdAt: '2026-09-28T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false }], paused: false, pauseReason: null, steers: [], withdrawn: [], loaded: true }) })));
    expect(view.button('cell:t1').disabled).toBe(true);
    expect(rowButton()!.disabled).toBe(true);
    expect(view.button('cell:t2').disabled, 'another command’s stays open').toBe(false);
  });

  it('where no port drives the session, the card’s button is greyed with the transcript’s reason, and keeps the keyboard', async () => {
    const store = await storeAt(at('held'), twoTurns().events);
    useSessions.setState({ records: new Map([[store.key, record(store.key, { holder: { kind: 'terminal', pid: 42 } })]]) });
    const view = card(store.key);
    const rowButton = transcriptRow(store.key, 'cell:t1');
    const button = view.button('cell:t1');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(accessibleDescription(button)).toMatch(/^Held by /);
    expect(accessibleDescription(button)).toBe(accessibleDescription(rowButton()!));
  });

  it('a press on the command jumps to its row: the folded turn opens and the jump names the call', async () => {
    const store = await storeAt(at('jump'), twoTurns().events);
    ready(store.key);
    const view = card(store.key);
    expect(useTranscriptStore.getState().rows(store.key).some((row) => row.id === 'cell:t1'), 'folded at first').toBe(false);
    fireEvent.click(view.command('cell:t1'));
    const entry = useTranscriptStore.getState().entries[store.key]!;
    expect(entry.jump?.focus).toBe('cell:t1');
    expect(entry.rows.some((row) => row.id === 'cell:t1'), 'its turn opened').toBe(true);
    expect(entry.rows.some((row) => row.id === 'cell:t2'), 'the other turn stays folded').toBe(false);
  });

  it('while it has rows the card holds the session’s transcript, so it follows the record with the session’s transcript closed', async () => {
    const store = await storeAt(at('held-open'), twoTurns().events);
    ready(store.key);
    const view = card(store.key);
    act(() => useTranscriptStore.getState().detach(store.key)); // the transcript's own view goes
    expect(useTranscriptStore.getState().attached(store.key), 'still attached: the card holds it').toBe(true);
    await store.push(grantOf('curl -s https://example.com -o page.html'));
    expect(view.order(), 'the record still reaches the card').toEqual(['cell:t2']);
    view.unmount();
    expect(useTranscriptStore.getState().attached(store.key), 'let go with the card').toBe(false);
  });

  it('no card with nothing to approve: a transcript with no block, one whose only block has no name, and one whose blocks are approved', async () => {
    const none = await storeAt(at('none'), (() => {
      const b = builder();
      b.turn('u1');
      b.end(['u1']);
      return b;
    })().events);
    expect(card(none.key).region()).toBeNull();
    cleanup();
    const unnamed = await storeAt(at('unnamed'), (() => {
      const b = builder();
      blockedTurn(b, 'u1', [{ id: 't1', command: 'make watch', input: { run_in_background: true } }]);
      return b;
    })().events);
    expect(card(unnamed.key).region()).toBeNull();
    cleanup();
    const approved = await storeAt(at('approved'), [...twoTurns().events, ...grantOf('curl -s https://example.com -o page.html')]);
    const view = card(approved.key);
    expect(view.order()).toEqual(['cell:t2']);
    await approved.push(later((() => {
      const b = builder('2026-09-28T12:00:00.000Z');
      b.emit('turn.started', { userMessageUuid: '22222222-2222-4222-8222-222222222222' as MessageUuid, origin: 'human' });
      b.emit('user.message', { messageUuid: '22222222-2222-4222-8222-222222222222' as MessageUuid, content: consentMessage('command', 'rm -rf build\nmake all'), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: 'rm -rf build\nmake all' }] });
      return b;
    })(), 'grant-2'));
    expect(view.region(), 'the last approved: the card is absent').toBeNull();
  });
});
