import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { resetSlots } from '../app/slots';
import { useAttention } from '../stores/attention';
import { resetComposerStore } from '../stores/composer';
import { resetShellStores } from '../test-support/shell-stores';
import { registerRequestRenderer, TranscriptSlot, useTranscriptStore } from '../transcript';
import { builder, request, tool } from '../transcript/model/test-events';
import { connectRequestCard, renderSessionRequest } from './index';
import { itemFor, permission, type RequestEvent } from './test-requests';
import { accessibleText } from '../test-support/accessible-text'; // board ticket 815

const APP = at('app-inline' as AppSessionId);
const bash = permission({ requestId: request('r1'), toolUseId: tool('b1'), toolName: 'Bash', displayName: 'Bash', input: { command: 'git status' } });
const read = permission({ requestId: request('r2'), toolUseId: tool('c1'), toolName: 'Read', displayName: 'Read', input: { file_path: '/p/a.ts' } });
// Another session's request carrying the same recorded id (a second replay of one fixture), for another tool use.
const twin = permission({ requestId: request('r1'), toolUseId: tool('other'), toolName: 'Edit', displayName: 'Edit', input: { file_path: '/p/b.ts' } });
const TWIN = at('app-twin' as AppSessionId);

// One turn with two pending requests, as C3 would stream them: since UX wave U1b both are drawn at the transcript's end.
function history(): SessionEvent[] {
  const b = builder();
  b.turn('u1', 'Look around');
  b.toolUse('b1', 'Bash', { command: 'git status' }, 'm1', 0);
  b.emit('permission.requested', payloadOf(bash));
  b.toolUse('c1', 'Read', { file_path: '/p/a.ts' }, 'm2', 0);
  b.emit('permission.requested', payloadOf(read));
  return b.events;
}
function payloadOf(event: RequestEvent & { kind: 'permission.requested' }) {
  const { requestId, toolUseId, toolName, displayName, input, description, decisionReasonType, suggestions, blockedPath } = event;
  return { requestId, toolUseId, toolName, displayName, input, description, decisionReasonType, suggestions, blockedPath };
}

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  // happy-dom has no layout: a viewport for the scroller and a height per row, so the virtualiser mounts rows (C6's own setup).
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

let disposeRenderer: () => void = () => {};
beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  const events = history();
  const invoke = (name: string, input: { appSessionId?: string; requestId?: string }) =>
    Promise.resolve(
      name === 'session.events'
        ? { ok: true, value: { events, lastSeq: events.length, complete: true } }
        : name === 'session.appEvents'
          ? { ok: true, value: { events: [] } }
          : name === 'attention.request'
          ? { ok: true, value: { event: { ...(input.appSessionId === bareOf(TWIN) ? twin : input.requestId === 'r1' ? bash : read), sessionId: events[0].sessionId } } }
          : { ok: false, error: { code: 'internal', message: `unexpected ${name}` } },
    );
  window.maws = { localMachine: TEST_MACHINE, invoke, on: () => () => {} } as unknown as PreloadBridge;
  const items: AttentionItem[] = [itemFor(bash, APP), itemFor(read, APP)];
  useAttention.getState().applySnapshot(items, TEST_MACHINE);
});
afterEach(() => {
  disposeRenderer();
  resetSlots();
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: PreloadBridge }).maws;
});

const end = () => document.querySelector<HTMLElement>('[data-request-end]');

describe('a request drawn in a slot of its session', () => {
  it('a request id two sessions share (two replays of one fixture) resolves to the item of the slot’s tool use', async () => {
    act(() => useAttention.getState().applySnapshot([itemFor(twin, TWIN), itemFor(bash, APP)], TEST_MACHINE)); // the twin's session is listed first
    const slotRow = { id: 'slot:r1', turnId: null, at: bash.at, kind: 'request_slot', requestId: 'r1', toolUseId: 'b1', requestKind: 'permission', toolName: 'Bash', requestedAt: bash.at } as never;
    const { renderSessionRequest } = await import('./inline');
    render(<>{renderSessionRequest(slotRow)}</>);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Run a command' })).toBeTruthy());
    expect(screen.queryByRole('heading', { name: 'Edit b.ts' })).toBeNull();
  });

  it('an unreadable request’s card in a row says so, and its Retry reads it again', async () => {
    const item = itemFor(bash, APP);
    useAttention.setState({ requests: new Map([[item.id, null]]), unreadable: new Map([[item.id, 'no host']]) });
    const slotRow = { id: 'slot:r1', turnId: null, at: bash.at, kind: 'request_slot', requestId: 'r1', toolUseId: 'b1', requestKind: 'permission', toolName: 'Bash', requestedAt: bash.at } as never;
    const { renderSessionRequest } = await import('./inline');
    render(<div data-testid="inline">{renderSessionRequest(slotRow)}</div>);
    const inline = screen.getByTestId('inline');
    expect(accessibleText(inline.querySelector('[role="alert"]')!)).toBe('The request could not be readRetry'); // why is the words' tip (board ticket 815)
    act(() => inline.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    await waitFor(() => expect(useAttention.getState().requests.get(item.id)).toMatchObject({ requestId: 'r1' }));
    expect(useAttention.getState().unreadable.has(item.id)).toBe(false);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Run a command' })).toBeTruthy());
  });
});

// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7; the review's findings 2 and 6): a peer's
// conversation in the Peers panel, mounted through the real slot with the registered card.
describe('a peer’s mount', () => {
  // the twin of `bash` in another session under the same request and tool use ids, which the slot cannot tell apart
  const same = permission({ requestId: request('r1'), toolUseId: tool('b1'), toolName: 'Edit', displayName: 'Edit', input: { file_path: '/p/b.ts' } });
  const slotRow = { id: 'slot:r1', turnId: null, at: bash.at, kind: 'request_slot', requestId: 'r1', toolUseId: 'b1', requestKind: 'permission', toolName: 'Bash', requestedAt: bash.at } as never;

  it('hands the card its session, so a request id another session shares answers the peer', async () => {
    act(() => useAttention.getState().applySnapshot([itemFor(same, TWIN), itemFor(bash, APP)], TEST_MACHINE)); // the twin's session listed first
    const scopes: unknown[] = [];
    act(() => {
      disposeRenderer = registerRequestRenderer((slot, scope) => {
        scopes.push(scope);
        return renderSessionRequest(slot, scope);
      });
    });
    render(<TranscriptSlot appSessionId={APP} mount="peer-live" />);
    await waitFor(() => expect(scopes.length).toBeGreaterThan(0));
    expect(scopes.every((scope) => JSON.stringify(scope) === JSON.stringify({ appSessionId: APP, readOnly: false }))).toBe(true);
    cleanup();
    render(<>{renderSessionRequest(slotRow, { appSessionId: APP, readOnly: false })}</>);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Run a command' })).toBeTruthy());
    expect(screen.queryByRole('heading', { name: 'Edit b.ts' })).toBeNull();
  });

  it('read only, draws every waiting request at the end as words, with no card and no control; a row’s form too', async () => {
    act(() => {
      disposeRenderer = connectRequestCard();
    });
    act(() => useAttention.getState().applySnapshot([itemFor(bash, APP, { summary: 'Run git status' }), itemFor(read, APP, { summary: 'Read a.ts' })], TEST_MACHINE));
    render(<TranscriptSlot appSessionId={APP} mount="peer-read-only" />);
    await waitFor(() => expect(end()).not.toBeNull());
    expect([...end()!.querySelectorAll('[data-waiting-line]')].map((line) => line.textContent)).toEqual([expect.stringContaining('Run git status'), expect.stringContaining('Read a.ts')]);
    expect(end()!.querySelectorAll('button, [data-request-card]')).toHaveLength(0);
    cleanup();
    const row = render(<>{renderSessionRequest(slotRow, { appSessionId: APP, readOnly: true })}</>);
    expect(row.container.textContent).toContain('Run git status');
    expect(row.container.querySelectorAll('button, [data-request-card]')).toHaveLength(0);
  });
});
