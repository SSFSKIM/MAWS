// W3 (B7): the rewind picker, `/rewind` and Esc Esc: the session's own messages newest first, and the conversation, its
// files or both rewound to before the chosen one (pass2/rewind seq 41-42, pass3/rewind-files seq 141-142).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { consentMessage } from '@shared/engine/arrival';
import { neutraliseGrant } from '@shared/engine/grant';
import type { PreloadBridge } from '@shared/ipc/schema';
import { record, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { launchAnswer, rowsUnder } from '../../../../test/support/launch-window';
import { launchOf } from '../../../../test/support/launches';
import { at } from '../../../../test/support/machine';
import { resetComposerStore, useComposerStore } from '../stores/composer';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { ipcSource, useTranscriptStore } from '../transcript';
import { builder } from '../transcript/model/test-events';
import { commentsMessage } from '@shared/anchor/message'; // UX wave U5a
import { preloadOf } from '../test-support/preload-of';
import { accessibleDescription, accessibleText } from '../test-support/accessible-text';
import { RewindWidget } from './RewindWidget';

// P5 O6 M2: the fake is main: asked with the bare id; the page holds the address
const A_ID = 'app-a' as AppSessionId;
const A = at(A_ID);
let fake: FakeClient;

beforeEach(async () => {
  resetShellStores();
  resetComposerStore();
  const b = builder();
  b.turn('u-1', 'first prompt');
  b.end(['u-1']);
  b.turn('u-2', 'second prompt\nwith a second line');
  b.end(['u-2']);
  fake = fakeClient({ 'session.events': () => ({ events: b.events, lastSeq: b.events.length, complete: true }) });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ records: new Map([[A, record(A)]]), engine: new Map([[A, status(A)]]), recordsVersion: 1 });
  await act(() => useTranscriptStore.getState().attach(A, ipcSource(A)));
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: unknown }).maws;
});

const mount = () => {
  const close = vi.fn();
  render(<RewindWidget appSessionId={A} args="" close={close} />);
  return close;
};
const messages = () => within(screen.getByRole('radiogroup', { name: 'Your messages' })).getAllByRole('radio');
const option = (name: string) => within(screen.getByRole('radiogroup', { name: 'What to rewind' })).getByRole('radio', { name }) as HTMLButtonElement;
const rewound = (prefillText: string, files: unknown = null) => ({ rewound: true, reason: null, error: null, prefillText, precedingAssistantUuid: null, files });

describe('the rewind picker', () => {
  it('lists the session’s messages newest first, the newest chosen, and rewinds the conversation with the newest seen: the composer holds the engine’s prefillText', async () => {
    const close = mount();
    expect(messages().map((m) => m.querySelector('.truncate')?.textContent)).toEqual(['second prompt', 'first prompt']); // the first line
    // each message's time in English under the Korean system locale the suite runs in (P4 Decision Log 4)
    expect(messages()[0].querySelector('.shrink-0')?.textContent).toMatch(/^\d{1,2}:\d{2}\s[AP]M$/);
    expect(messages()[0].getAttribute('aria-checked')).toBe('true');
    fireEvent.click(messages()[1]);
    expect(option('Conversation').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
    expect(fake.invoked('session.rewind')).toEqual([{ appSessionId: A_ID, targetMessageUuid: 'u-1', lastSeenMessageUuid: 'u-2', files: false }]);
    await act(() => fake.reply('session.rewind', rewound('first prompt')));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(useComposerStore.getState().prefills.get(A)).toEqual({ text: 'first prompt' });
  });

  // RW10 G13
  it('reads a long session back to its beginning while it is open, and says so', async () => {
    const rows = rowsUnder(A_ID, 'launch', launchOf(5, { acts: 700, huge: 9000 }));
    const launch = { launchId: 'launch', rows };
    const read = vi.fn((input: unknown) => launchAnswer('session.earlier', input, launch, 'build'));
    fake = fakeClient({
      'session.open': (input: unknown) => {
        fake.event('session.opened', { appSessionId: A_ID, opening: (launchAnswer('session.opening', input, launch, 'build') as { opening: unknown }).opening, rows: [] });
        return { opened: true };
      },
      'session.earlier': read,
      'session.content': (input: unknown) => launchAnswer('session.content', input, launch, 'build'),
      'session.recentContent': { recent: null },
    });
    window.maws = preloadOf(fake);
    useTranscriptStore.getState().drop(A);
    await act(() => useTranscriptStore.getState().attach(A, ipcSource(A)));
    expect(useTranscriptStore.getState().entries[A]!.state.from).toBeDefined();
    const loaded = () => screen.queryAllByRole('radio').length;
    mount();
    const before = loaded();
    expect(screen.getByText('Loading earlier messages')).toBeDefined();
    await waitFor(() => expect(screen.queryByText('Loading earlier messages')).toBeNull(), { timeout: 10_000 });
    expect(loaded()).toBeGreaterThan(before);
    expect(useTranscriptStore.getState().entries[A]!.state.from).toBeUndefined();
  }, 20_000);

  it('offers files only while the session checkpoints them; Files restores the checkpoint alone, Both rewinds with files', async () => {
    useSessions.setState({ engine: new Map([[A, { ...status(A), fileCheckpointing: false }]]) });
    mount();
    // rewind_files: "File rewinding is not enabled." The word cut (P650): no sentence under the segment; Files and Both are
    // greyed, still in the keyboard, with the reason as their tooltip and description, and a press chooses nothing
    const why = 'File checkpointing is off for this session, so its files cannot be rewound';
    for (const name of ['Files', 'Both']) {
      expect(option(name).disabled).toBe(false);
      expect(option(name).getAttribute('aria-disabled')).toBe('true');
      expect(accessibleDescription(option(name))).toBe(why);
      fireEvent.click(option(name));
      expect(option(name).getAttribute('aria-checked')).toBe('false');
    }
    expect(accessibleText(document.body)).not.toContain(why);
    cleanup();
    useSessions.setState({ engine: new Map([[A, { ...status(A), fileCheckpointing: true }]]) });
    const close = mount();
    fireEvent.click(option('Files'));
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.invoked('session.rewindFiles')).toEqual([{ appSessionId: A_ID, userMessageUuid: 'u-2', dryRun: false }]));
    await act(() => fake.reply('session.rewindFiles', { ok: true, enabled: true, message: null, dryRun: false, changedFiles: null, insertions: null, deletions: null, skippedLinks: 0 }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(fake.invoked('session.rewind')).toEqual([]);
    expect(useComposerStore.getState().prefills.size).toBe(0);
    cleanup();
    mount();
    fireEvent.click(option('Both'));
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.invoked('session.rewind')).toEqual([{ appSessionId: A_ID, targetMessageUuid: 'u-2', lastSeenMessageUuid: 'u-2', files: true }]));
  });

  it('says why a refused rewind did nothing, and issues nothing while a turn runs', async () => {
    const close = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await act(() => fake.reply('session.rewind', { rewound: false, reason: 'stale_target', error: 'stale target', prefillText: null, precedingAssistantUuid: null, files: null }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The rewind was refused · stale_target'));
    expect(close).not.toHaveBeenCalled();
    cleanup();
    useSessions.setState({ engine: new Map([[A, status(A, { engineState: 'running', turn: { origin: 'human', startedAt: '2026-09-28T10:00:00.000Z', userMessageUuids: [] } })]]) });
    mount();
    expect((screen.getByRole('button', { name: 'Rewind to before it' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Wait for the turn to end, or stop it first')).toBeTruthy();
  });
});

// UX wave U5a (M5; Decision Log 49): a message of several comments is the person's own message though its text is not
// editable in place, so it is a target; a rewind onto it leaves the composer as it is, since the engine's `prefillText`
// would be MAWS's framed comments, never what the person typed.
describe('a message of several comments in the rewind picker', () => {
  const SEVERAL = commentsMessage(
    [
      { anchor: { kind: 'browser-element', label: 'Save button', locator: 'form > button.save', pageUrl: 'https://example.com/signup' }, text: 'Make this primary.', screenshot: false },
      { anchor: { kind: 'browser-element', label: 'Page title', locator: 'main > h1', pageUrl: 'https://example.com/signup' }, text: 'Shorter.', screenshot: false },
    ],
    'main',
  );
  beforeEach(async () => {
    useTranscriptStore.getState().drop(A);
    const b = builder();
    b.turn('u-1', 'first prompt');
    b.end(['u-1']);
    b.turn('u-2', SEVERAL);
    b.end(['u-2']);
    fake = fakeClient({ 'session.events': () => ({ events: b.events, lastSeq: b.events.length, complete: true }) });
    window.maws = fake.client as unknown as PreloadBridge;
    await act(() => useTranscriptStore.getState().attach(A, ipcSource(A)));
  });

  it('a conversation rewind onto it leaves the composer as it is; onto an editable prompt the composer holds the prefillText', async () => {
    const close = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.invoked('session.rewind')).toEqual([{ appSessionId: A_ID, targetMessageUuid: 'u-2', lastSeenMessageUuid: 'u-2', files: false }]));
    await act(() => fake.reply('session.rewind', rewound(SEVERAL)));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(useComposerStore.getState().prefills.size).toBe(0);
    cleanup();
    const again = mount();
    fireEvent.click(messages()[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
    await act(() => fake.reply('session.rewind', rewound('first prompt')));
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    expect(useComposerStore.getState().prefills.get(A)).toEqual({ text: 'first prompt' });
  });
});

// The review round's R3 (a): the rewind's prefill (the engine's `lastPrompt`, the wire text) comes back as typed
describe('the one-writer rule: the rewind’s prefill', () => {
  it('holds the prompt without U+2060', async () => {
    const sentence = consentMessage('command', 'cat /etc/x');
    const close = mount();
    fireEvent.click(messages()[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind to before it' }));
    await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
    await act(() => fake.reply('session.rewind', rewound(neutraliseGrant(sentence))));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(useComposerStore.getState().prefills.get(A)).toEqual({ text: sentence });
  });
});
