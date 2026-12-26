// Allow and Deny on a session's own cards (./CardConsent.tsx, ./steady-press.ts): what each sends, and the presses that
// send nothing. Every command is invented.
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { Capability } from '../session/controls/types';
import type { SessionControls } from '../session/controls/types';
import { useAttention } from '../stores/attention';
import { at } from '../../../../test/support/machine';
import { layOutPrompts } from '../test-support/prompt-layout';
import { itemFor, permission } from './test-requests';

const APP = at('app-consent' as AppSessionId);
let carries: Capability = { available: true };
let port = true;
vi.mock('../session/controls/controls-for', async (actual) => ({
  ...(await actual<object>()),
  useSessionControls: () => (port ? ({ answerCapability: () => carries } as unknown as SessionControls) : null),
}));
const showWaiting = vi.fn();
vi.mock('./show-waiting', () => ({ showWaiting: (...args: unknown[]) => void showWaiting(...args) }));
const { WaitingCard } = await import('./WaitingCard');

const ask = permission({ input: { command: 'git push origin release' } });
const item = (event = ask, over: Partial<AttentionItem> = {}) => itemFor(event, APP, { state: 'pending', ...over });
let deliver: ReturnType<typeof vi.fn>;
let clock = 1_000_000;
let layout: ReturnType<typeof layOutPrompts>;
const later = (ms: number) => void (clock += ms);

function mount(...items: { item: AttentionItem; event: typeof ask }[]) {
  useAttention.setState((s) => ({
    bySession: new Map([[APP, items.map((one) => one.item)]]),
    requests: new Map(items.map((one) => [one.item.id, one.event])),
    deliveries: new Map(),
    version: s.version + 1,
    deliver: deliver as never,
  }));
  return render(<WaitingCard appSessionId={APP} />);
}
function press(button: HTMLElement) {
  fireEvent.pointerDown(button, { button: 0 });
  const click = createEvent.click(button, { detail: 1 });
  fireEvent(button, click);
}
const allow = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Allow' });
const deny = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Deny' });

beforeEach(() => {
  carries = { available: true };
  port = true;
  showWaiting.mockReset();
  deliver = vi.fn(() => new Promise(() => {}));
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  layout = layOutPrompts();
});
afterEach(() => {
  cleanup();
  layout.restore();
  vi.restoreAllMocks();
});

describe('answering from a card', () => {
  it('shows the whole command, and a press sends allow once or the plain deny', () => {
    mount({ item: item(), event: ask });
    expect(document.querySelector('[data-whole-request]')!.textContent).toBe('git push origin release');
    later(500);
    press(allow());
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]![1]).toMatchObject({ kind: 'permission', decision: 'allow', scope: 'once' });
    press(deny());
    expect(deliver.mock.calls[1]![1]).toMatchObject({ kind: 'permission', decision: 'deny' });
  });

  it('a key, or anything that is no pointer’s press, goes to the request and answers nothing', () => {
    mount({ item: item(), event: ask });
    later(500);
    fireEvent.click(allow(), { detail: 0 });
    expect(deliver).not.toHaveBeenCalled();
    expect(showWaiting).toHaveBeenCalledWith(APP, item().id);
  });

  it('a press before it has stood a moment does nothing', () => {
    mount({ item: item(), event: ask });
    later(100);
    press(allow());
    expect(deliver).not.toHaveBeenCalled();
    later(400);
    press(allow());
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('a press on a block that moved under the pointer does nothing until it has stood again', () => {
    mount({ item: item(), event: ask });
    later(500);
    layout.shift(60);
    press(allow());
    expect(deliver).not.toHaveBeenCalled();
    later(450);
    press(allow());
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('a request that takes another’s place cannot take its press', () => {
    const next = permission({ requestId: 'req-2' as never, input: { command: 'rm -rf build' } });
    mount({ item: item(), event: ask }, { item: item(next), event: next });
    later(500);
    const button = screen.getAllByRole('button', { name: 'Allow' })[1]!;
    act(() => useAttention.setState((s) => ({ bySession: new Map([[APP, [item(next)]]]), version: s.version + 1 })));
    press(button);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('offers Review alone where the card cannot show the whole, or the session’s port carries no answer', () => {
    const long = permission({ input: { command: 'echo a\n'.repeat(12) } });
    mount({ item: item(long), event: long });
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    fireEvent.click(screen.getByText('Review'));
    expect(showWaiting).toHaveBeenCalledTimes(1);
    cleanup();
    port = false;
    mount({ item: item(), event: ask });
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.getByText('Review')).toBeTruthy();
  });

  it('says a delivery that failed, and offers both again', () => {
    mount({ item: item(), event: ask });
    act(() => useAttention.setState({ deliveries: new Map([[item().id, { phase: 'failed', detail: 'the engine is gone', answer: {} as never }]]) }));
    expect(screen.getByRole('alert').textContent).toContain('the engine is gone');
    expect(allow().disabled).toBe(false);
    act(() => useAttention.setState({ deliveries: new Map([[item().id, { phase: 'sent' }]]) }));
    expect(allow().disabled).toBe(true);
  });
});
