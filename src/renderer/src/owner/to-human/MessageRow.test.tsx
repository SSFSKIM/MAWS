import type { SessionEvent } from '@shared/graph/events';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { rowId, turnId } from '../../transcript/model/keys';
import type { Row } from '../../transcript/model/rows';
import { BASH_RESULT, builder, tool, uuid } from '../../transcript/model/test-events';
import type { TranscriptSource } from '../../transcript/source/types';
import { Disclosures, NO_ACTIONS, TranscriptProvider, type TranscriptContextValue } from '../../transcript/view/context';
import { Transcript } from '../../transcript/view/Transcript';
import { ToHumanMessageRow } from './MessageRow';

const KEY = 'app-message';
const ROW: Extract<Row, { kind: 'to_human' }> = {
  id: rowId.toHuman(tool('c1')), turnId: turnId.ofMessage(uuid('u1')), at: '2026-10-20T10:00:00.000Z', kind: 'to_human', toolUseId: tool('c1'), text: 'Stage 1 is done: **37** labels missing.', pending: false,
};

afterEach(() => {
  cleanup();
  useTranscriptStore.setState({ entries: {} });
});

function draw(context: Partial<TranscriptContextValue>, lanes: Record<string, boolean>) {
  useTranscriptStore.setState({ entries: Object.fromEntries(Object.entries(lanes).map(([key, ownerLane]) => [key, { state: { ui: { ownerLane } } }])) as never });
  const value: TranscriptContextValue = { storeKey: KEY, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't', ...context };
  return render(<TranscriptProvider value={value}><ToHumanMessageRow row={ROW} /></TranscriptProvider>).container;
}
describe('ToHumanMessageRow', () => {
  it.each([true, false])('draws the message as the mod does with the lane %s, preserving Markdown and call identity', (lane) => {
    const container = draw({}, { [KEY]: lane });
    expect(container.textContent).toBe('● messageStage 1 is done: 37 labels missing.'); // UX wave U2b: its label, then its body
    expect(container.querySelector('.owner-message-ink [data-streamdown="strong"]')?.textContent).toBe('37');
    expect(container.querySelector('[data-to-human-call]')?.getAttribute('data-to-human-call')).toBe('c1');
    expect(container.querySelector('[data-owner-card], [data-owner-report]')).toBeNull();
  });

  it.each([{ presentation: 'local' }, { variant: 'child' }, { storeKey: '' }] as const)('uses the same drawing for %j', (context) => {
    const container = draw(context, { [KEY]: true });
    expect(container.querySelector('.owner-message-ink')?.textContent).toBe('● messageStage 1 is done: 37 labels missing.');
    expect(container.querySelector('[data-owner-card], [data-owner-report]')).toBeNull();
  });
});

// The row through a mounted transcript, as the session view draws it (the report-view suite's mount).
describe('a message tool’s call in a mounted transcript', () => {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.hasAttribute('data-transcript-scroller')) return 4000;
        if (this.hasAttribute('data-index')) return 40;
        return 0;
      },
    });
  });
  afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

  let keys = 0;
  async function mounted(events: SessionEvent[], ownerLane: boolean) {
    const source: TranscriptSource = { key: `message-row-${++keys}`, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
    render(<Transcript source={source} variant="session" ownerLane={ownerLane} browserActivity={false} /* no browser of its own to list */ />);
    await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
    await act(() => Promise.resolve());
  }
  function turn() {
    const b = builder();
    b.turn('u1', 'Run the stages');
    b.toolUse('c1', 'mcp__maws__message', { text: 'Stage 1 is done.' }, 'm1', 0);
    b.result('c1', [{ type: 'text', text: 'sent' }]);
    b.toolUse('t1', 'Bash', { command: 'sh stage.sh 2' }, 'm1', 1);
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('m2', 0, '<message>Both stages ran.</message>');
    b.end(['u1']);
    return b.events;
  }

  it('the to-human view draws the message in sight and the command after it under one record, never as an MCP row', async () => {
    await mounted(turn(), true);
    const cards = () => [...document.querySelectorAll('[data-kind="to_human"] .owner-message-ink')].map((element) => element.textContent);
    const cells = () => [...document.querySelectorAll('[data-kind="cell"]')].map((element) => element.closest('[data-row-id]')?.getAttribute('data-row-id')); // board ticket 852: a run of one draws no call until it opens
    await waitFor(() => expect(cards()).toEqual(['● messageStage 1 is done.']));
    const record = screen.getByRole('button', { name: '› working record' }); // the call is the message, not one of the calls
    expect(record.getAttribute('aria-expanded')).toBe('false');
    expect(cells()).toEqual([]);
    expect(document.querySelector('[data-kind="to_human"] [data-to-human-call="c1"]')).not.toBeNull();

    // The record opens directly onto the command, the turn's line in its place with no fold of its own.
    fireEvent.click(record);
    await waitFor(() => expect(cells()).toEqual(['cell:t1']));
    const fold = screen.getByRole('button', { name: '‹ fold to report' });
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-kind="divider"] .transcript-turn-line')?.textContent).toMatch(/^\d+s · Ran a command$/); // UX wave U2 (O-15); the word cut (T1): the duration alone
    expect(document.querySelector('[data-kind="divider"] .transcript-disclosure')).toBeNull();
    expect(document.querySelectorAll('[data-kind="record_fold"]')).toHaveLength(1);
    expect(cards()).toEqual(['● messageStage 1 is done.']);

    fireEvent.click(fold);
    await waitFor(() => expect(cells()).toEqual([]));
    expect(screen.getByRole('button', { name: '› working record' }).getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-kind="divider"]')).toBeNull(); // a closed turn's line shows only with a record of it open
    expect(cards()).toEqual(['● messageStage 1 is done.']);
  });

  it('with the lane off, the message stays in view as a span with its turn folded, as the `<message>` span after it does', async () => {
    await mounted(turn(), false);
    const spans = () => [...document.querySelectorAll('.owner-message-ink')].map((element) => element.textContent);
    await waitFor(() => expect(spans()).toEqual(['● messageStage 1 is done.', '● messageBoth stages ran.']));
    expect(document.querySelectorAll('[data-kind="cell"]')).toHaveLength(0); // the work folded: the command's cell is out of view
    expect(document.querySelector('[data-owner-card]')).toBeNull();
  });
});

describe('subagent relayed messages and replies (doperpowers issue 852)', () => {
  const RELAYED: Extract<Row, { kind: 'to_human' }> = {
    id: rowId.toHumanRelayed(uuid('rel-1')),
    turnId: turnId.ofMessage(uuid('u1')),
    at: '2026-12-13T10:00:00.000Z',
    kind: 'to_human',
    toolUseId: null,
    text: 'Found **2** issues.',
    pending: false,
    relayed: { messageUuid: uuid('rel-1'), from: 'Review diff', agentId: 'agent-1' as never, agentType: 'reviewer' },
  };
  const REPLY: Extract<Row, { kind: 'to_human' }> = {
    id: rowId.toHumanReply(uuid('rep-1')),
    turnId: null,
    at: '2026-12-13T10:00:05.000Z',
    kind: 'to_human',
    toolUseId: null,
    text: 'Fix issue 1 first.',
    pending: false,
    reply: { messageUuid: uuid('rep-1'), to: 'Review diff', agentId: 'agent-1' as never, replyTo: 'rel-1' },
  };

  const NO_SUB = () => () => {};

  it('draws a relayed message with sender header and inline reply composer that sends via replyToSubagent', async () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    const value: TranscriptContextValue = {
      storeKey: KEY,
      variant: 'session',
      actions: { ...NO_ACTIONS, replyToSubagent: { subscribe: NO_SUB, isAvailable: () => true, send } },
      rewind: null,
      renderRequest: null,
      disclosures: new Disclosures(),
      idPrefix: 't',
    };
    const { container } = render(
      <TranscriptProvider value={value}>
        <ToHumanMessageRow row={RELAYED} />
      </TranscriptProvider>,
    );
    expect(container.querySelector('.owner-message-label')?.textContent).toBe('● message · from subagent “Review diff”');
    expect(container.querySelector('.owner-message-ink [data-streamdown="strong"]')?.textContent).toBe('2');

    const replyBtn = screen.getByRole('button', { name: 'reply' });
    fireEvent.click(replyBtn);
    const input = screen.getByRole('textbox', { name: 'Reply to subagent “Review diff”' });
    fireEvent.change(input, { target: { value: 'Fix issue 1 first.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(send).toHaveBeenCalledWith(KEY, 'agent-1', 'Fix issue 1 first.', { to: 'Review diff', replyTo: 'rel-1' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('keeps the draft and shows the refusal error when replyToSubagent fails', async () => {
    const send = vi.fn(async () => ({ ok: false as const, message: 'Agent was stopped.' }));
    const value: TranscriptContextValue = {
      storeKey: KEY,
      variant: 'session',
      actions: { ...NO_ACTIONS, replyToSubagent: { subscribe: NO_SUB, isAvailable: () => true, send } },
      rewind: null,
      renderRequest: null,
      disclosures: new Disclosures(),
      idPrefix: 't',
    };
    render(
      <TranscriptProvider value={value}>
        <ToHumanMessageRow row={RELAYED} />
      </TranscriptProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'reply' }));
    const input = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Still here?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Agent was stopped.'));
    expect(input.value).toBe('Still here?');
  });

  it('hides the reply button when unavailable, read-only, or missing agentId, and draws reply rows', () => {
    const value: TranscriptContextValue = {
      storeKey: KEY,
      variant: 'session',
      actions: { ...NO_ACTIONS, replyToSubagent: { subscribe: NO_SUB, isAvailable: () => false, send: vi.fn() } },
      rewind: null,
      renderRequest: null,
      disclosures: new Disclosures(),
      idPrefix: 't',
    };
    const { container } = render(
      <TranscriptProvider value={value}>
        <ToHumanMessageRow row={RELAYED} />
        <ToHumanMessageRow row={REPLY} />
      </TranscriptProvider>,
    );
    expect(screen.queryByRole('button', { name: 'reply' })).toBeNull();
    expect(container.querySelector('.owner-message-reply-label')?.textContent).toBe('↳ you · replied to subagent “Review diff”');
    expect(container.querySelector('[data-to-human-reply="rep-1"]')?.textContent).toContain('Fix issue 1 first.');
  });

  it('keeps pending sending state across remounts and does not reopen a closed composer on completion', async () => {
    let finish!: (result: { ok: true }) => void;
    const send = vi.fn(() => new Promise<{ ok: true }>((resolve) => { finish = resolve; }));
    const disclosures = new Disclosures();
    const value: TranscriptContextValue = {
      storeKey: KEY,
      variant: 'session',
      actions: { ...NO_ACTIONS, replyToSubagent: { subscribe: NO_SUB, isAvailable: () => true, send } },
      rewind: null,
      renderRequest: null,
      disclosures,
      idPrefix: 't',
    };
    render(
      <TranscriptProvider value={value}>
        <ToHumanMessageRow row={RELAYED} />
      </TranscriptProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'reply' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Ship it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledTimes(1);

    // Close and reopen while in flight: Send remains disabled so it cannot double-send
    fireEvent.click(screen.getByRole('button', { name: 'reply' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'reply' }));
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);

    // Close again, then resolve: composer stays closed (does not toggle back open)
    fireEvent.click(screen.getByRole('button', { name: 'reply' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    await act(async () => {
      finish({ ok: true });
    });
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('focuses the textarea when opened by click, but does not steal focus on a virtualized remount', () => {
    const disclosures = new Disclosures();
    const value: TranscriptContextValue = {
      storeKey: KEY,
      variant: 'session',
      actions: { ...NO_ACTIONS, replyToSubagent: { subscribe: NO_SUB, isAvailable: () => true, send: vi.fn() } },
      rewind: null,
      renderRequest: null,
      disclosures,
      idPrefix: 't',
    };
    const other = document.createElement('input');
    document.body.appendChild(other);
    try {
      const first = render(
        <TranscriptProvider value={value}>
          <ToHumanMessageRow row={RELAYED} />
        </TranscriptProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'reply' }));
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Reply to subagent “Review diff”' }));

      // Simulate scrolling out (unmount), user focusing another input, then scrolling back (remount)
      first.unmount();
      other.focus();
      expect(document.activeElement).toBe(other);
      render(
        <TranscriptProvider value={value}>
          <ToHumanMessageRow row={RELAYED} />
        </TranscriptProvider>,
      );
      expect(screen.getByRole('textbox', { name: 'Reply to subagent “Review diff”' })).toBeTruthy();
      expect(document.activeElement).toBe(other);
    } finally {
      other.remove();
    }
  });
});
