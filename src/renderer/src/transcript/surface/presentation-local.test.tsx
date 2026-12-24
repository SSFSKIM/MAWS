// P2-E1 (M2): a transcript mounted with `presentation: 'local'` (the comment card's) draws the owner channel's marks
// through MAWS's own presenter even while the engine's surface is attached, and asks the surface nothing for assistant
// text (P2-E1 document, D6).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { builder } from '../model/test-events';
import { Disclosures, NO_ACTIONS, TranscriptProvider } from '../view/context';
import { RowView } from '../view/rows/Row';
import type { TranscriptSource } from '../source/types';

afterEach(() => {
  cleanup();
  resetSurfaceRegistry();
});

// P5 O6 M2: a session's store key is its id, an address on the page (rows/test-support's `storeWith` keys bare ids, which
// the client refuses to send), so these sessions' stores are keyed by addresses.
let keys = 0;
async function sessionStoreWith(events: SessionEvent[]) {
  const key = at(`local-${++keys}`);
  const source: TranscriptSource = { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  await useTranscriptStore.getState().attach(key, source);
  return { key, rows: () => useTranscriptStore.getState().rows(key) };
}

function Transcript({ storeKey, presentation }: { storeKey: string; presentation?: 'local' }) {
  const rows = useTranscriptStore((s) => s.entries[storeKey].rows);
  return (
    <TranscriptProvider value={{ storeKey, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 'test', sessionDirectory: null, presentation }}>
      {rows.map((row) => (
        <RowView key={row.id} row={row} />
      ))}
    </TranscriptProvider>
  );
}

async function attachedSession(text: string) {
  const b = builder();
  b.turn('u');
  b.text('only', 0, text);
  b.end(['u']);
  const store = await sessionStoreWith(b.events);
  const id = store.key as AppSessionId;
  const fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  return { store, fake };
}

const assistantAsks = (fake: ReturnType<typeof fakeClient>) => (fake.invoked('session.ui.render') as { component: string }[]).filter((a) => a.component === 'AssistantMessage');

it('forced local: an attached session’s marked answer draws MAWS’s presenter, asking the surface nothing for it', async () => {
  const { store, fake } = await attachedSession('<to-human>Heading enlarged.</to-human>');
  const view = render(<Transcript storeKey={store.key} presentation="local" />);
  expect(view.container.querySelectorAll('.owner-message-ink')).toHaveLength(1);
  expect(view.container.querySelector('[data-owner-report]')).toBeNull();
  expect(screen.getByText('Heading enlarged.')).toBeTruthy();
  expect(view.container.textContent).not.toContain('<to-human>');
  expect(assistantAsks(fake)).toHaveLength(0);
});

// UX wave U2b (panel finding 1): a message tool's message in the card's thread draws through MAWS too: its row asks the
// surface nothing, by the same rule assistant text follows.
async function attachedMessageCall() {
  const b = builder();
  b.turn('u');
  b.toolUse('m1', 'mcp__to-human__message', { text: 'The table is sorted.' });
  b.result('m1', 'sent');
  b.end(['u']);
  const store = await sessionStoreWith(b.events);
  const id = store.key as AppSessionId;
  const fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  return { store, fake };
}
const toolUseAsks = (fake: ReturnType<typeof fakeClient>) => (fake.invoked('session.ui.render') as { component: string }[]).filter((a) => a.component === 'ToolUse');

it('forced local: an attached session’s message tool row asks the surface nothing (the card draws it through MAWS)', async () => {
  const { store, fake } = await attachedMessageCall();
  expect(store.rows().some((r) => r.kind === 'to_human')).toBe(true);
  render(<Transcript storeKey={store.key} presentation="local" />);
  expect(screen.getByText('The table is sorted.')).toBeTruthy();
  expect(toolUseAsks(fake)).toHaveLength(0);
});
