// The to-human view where MAWS draws it (UX wave U2b, the mirror): the work between two rows the person reads is one
// record line until it is opened, no turn folds while the view is in force, and individual messages remain in authored
// Markdown flow and attached mods draw them.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { BASH_RESULT, builder } from '../../transcript/model/test-events';
import type { TranscriptSource } from '../../transcript/source/types';
import { Transcript } from '../../transcript/view/Transcript';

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
afterEach(() => {
  cleanup();
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map() });
});

let keys = 0;
function sourceOf(events: SessionEvent[]): TranscriptSource {
  return {
    key: at(`report-view-${++keys}`), // P5 O6 M2: the key names the session as the page does
    subscribe: () => () => {},
    snapshot: () => Promise.resolve(events),
  };
}

async function mounted(events: SessionEvent[]) {
  const source = sourceOf(events);
  render(<Transcript source={source} variant="session" ownerLane />);
  await waitFor(() => expect(useTranscriptStore.getState().entries[source.key!]?.phase).toBe('live'));
  return { key: source.key! };
}

const MARKED = 'Checking the tree. <to-human>The plan is to add the table.</to-human>';
// A marked turn (a marked commentary, a command, an unmarked answer) and an unmarked one after it.
function session() {
  const b = builder();
  b.turn('u1', 'Plan the table');
  b.text('m1', 0, MARKED);
  b.toolUse('t1', 'Bash', { command: 'ls' });
  b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
  b.text('m2', 0, 'Unmarked closing words.');
  b.end(['u1']);
  b.turn('u2', 'And now?');
  b.toolUse('t2', 'Bash', { command: 'pwd' });
  b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
  b.text('m3', 0, 'A plain answer.');
  b.end(['u2']);
  return b.events;
}

const records = () => screen.queryAllByRole('button', { name: /^› / });
const folds = () => screen.queryAllByRole('button', { name: '‹ fold to report' });
const dividers = () => [...document.querySelectorAll('[data-kind="divider"] .transcript-divider > .transcript-disclosure')] as HTMLElement[];
const turnLines = () => [...document.querySelectorAll('[data-kind="divider"] .transcript-turn-line')] as HTMLElement[];

describe('the report view', () => {
  it('at rest, an opened record shows its turn’s line completed, not running', async () => {
    const b = builder();
    b.turn('resting-user');
    b.toolUse('resting-tool', 'Bash', { command: 'ls' });
    b.result('resting-tool', 'ok', { structured: BASH_RESULT('ok') });
    b.text('resting-text', 0, '<message>Done.</message>');
    const source = sourceOf(b.events);
    render(<Transcript source={source} variant="session" ownerLane atRest />);
    await waitFor(() => expect(records()).toHaveLength(1));
    expect(turnLines()).toEqual([]); // a closed turn's line shows only with a record of it open
    fireEvent.click(records()[0]);
    await waitFor(() => expect(turnLines()).toHaveLength(1));
    expect(turnLines()[0].textContent).toMatch(/^\d+s$/); // the word cut (T1): a finished turn's duration alone, not Working; its rows say what was done
    expect(document.querySelector('[data-plugin-spinner]')).toBeNull();
  });

  it('folds each stretch between the rows the person reads under one line, and opens it in one click with no second fold', async () => {
    await mounted(session());
    await waitFor(() => expect(records()).toHaveLength(2)); // the first turn's work, and the second's (in force by time)
    expect(records()[0].getAttribute('aria-expanded')).toBe('false');
    expect(records().map((line) => line.textContent)).toEqual(['› Ran ls', '› Ran pwd']); // no summary is stored: what its calls did
    expect(screen.getByText('The plan is to add the table.', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Unmarked closing words.')).toBeNull();
    expect(screen.queryByText('A plain answer.')).toBeNull();
    expect(dividers()).toEqual([]); // MAWS folds no turn while the view is in force
    expect(turnLines()).toEqual([]);
    fireEvent.click(records()[0]);
    await waitFor(() => expect(screen.getByText('Unmarked closing words.')).toBeTruthy());
    expect(folds()).toHaveLength(1);
    expect(folds()[0].getAttribute('aria-expanded')).toBe('true');
    expect(turnLines()).toHaveLength(1); // the opened record's turn: its line, with no chevron
    expect(turnLines()[0].textContent).toMatch(/^\d+s$/); // the turn's line
    expect(document.querySelector('[data-kind="divider"] [aria-label="Turn summary"]')).not.toBeNull();
    expect(dividers()).toEqual([]);
    expect(document.querySelectorAll('[data-kind="group"], [data-kind="cell"]').length).toBeGreaterThan(0);
    expect(screen.queryByText('A plain answer.')).toBeNull(); // the other stretch stays closed
    fireEvent.click(folds()[0]);
    await waitFor(() => expect(screen.queryByText('Unmarked closing words.')).toBeNull());
    expect(records()).toHaveLength(2);
    expect(turnLines()).toEqual([]);
  });

  it('hands focus within the pane pressed: two panes of one session, each press focuses that pane’s other line', async () => {
    const source = sourceOf(session());
    const panes = [render(<Transcript source={source} variant="session" ownerLane />), render(<Transcript source={source} variant="session" ownerLane />)];
    const within = (pane: number, mark: '› ' | '‹ ') => [...panes[pane].container.querySelectorAll('button')].filter((button) => button.textContent?.startsWith(mark));
    await waitFor(() => expect(within(1, '› ')).toHaveLength(2));
    for (const pane of [1, 0]) {
      within(pane, '› ')[0].focus();
      fireEvent.click(within(pane, '› ')[0]);
      await waitFor(() => expect(within(pane, '‹ ')).toHaveLength(1));
      expect(document.activeElement).toBe(within(pane, '‹ ')[0]);
      fireEvent.click(within(pane, '‹ ')[0]);
      await waitFor(() => expect(within(pane, '‹ ')).toEqual([]));
      expect(document.activeElement).toBe(within(pane, '› ')[0]);
    }
  });
});

describe('the lane with an engine surface attached', () => {
  async function attached(events: SessionEvent[]) {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const mount = await mounted(events);
    useSessions.setState({ engine: new Map([[mount.key as AppSessionId, { ...status(mount.key), uiSurface: { clientId: 'maws-main' } }]]) });
    return { ...mount, fake };
  }
  const assistantAsks = (fake: ReturnType<typeof fakeClient>) => (fake.invoked('session.ui.render') as { component: string; props: { text: string } }[]).filter((a) => a.component === 'AssistantMessage').map((a) => a.props.text);

  it('both marked and unmarked texts are offered to the attached surface', async () => {
    const { fake, key } = await attached(session());
    await waitFor(() => expect(assistantAsks(fake)).toContain(MARKED));
    act(() => useTranscriptStore.getState().setView(key, 'transcript')); // the full transcript: no record holds a text out of sight
    expect(document.querySelector('[data-owner-card]')).toBeNull();
    await waitFor(() => expect(assistantAsks(fake)).toContain('A plain answer.'));
    expect(assistantAsks(fake)).toContain(MARKED);
  });
});
