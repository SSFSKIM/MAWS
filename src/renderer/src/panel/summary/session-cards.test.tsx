// The cards of what a session said, made and opened (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Bindings 3
// to 5) in the column, over its own events and invented answers of the library and GitHub; and the limits that are near.
// The rules behind them are ./last-turn.test.ts's and ./stand.test.ts's.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTIFACT_KINDS } from '@shared/artifacts/entity';
import type { SessionEvent } from '@shared/graph/events';
import type { CommandName } from '@shared/ipc/schema';
import { digest, record } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { queryClient } from '../../ipc/query';
import { resetLibrary } from '../../library/store';
import { list, read, row } from '../../pulls/fixtures';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { A, B, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { rowId } from '../../transcript/model/keys';
import { builder, tool } from '../../transcript/model/test-events';
import { bareOf, machineOf } from '@shared/machine/address';
import { CARDS_COPY } from '../copy';
import { useCardChoices } from './parts';
import { Summary } from './Summary';
import { nearLimits } from './Trouble';

const NO_ROWS = { rows: [], counts: Object.fromEntries(ARTIFACT_KINDS.map((kind) => [kind, 0])) };
let fake: FakeClient;
let given: Partial<Record<CommandName, unknown>>;
const NAMES = ['git.watch', 'git.unwatch', 'layout.get', 'layout.set', 'library.list', 'pulls.states', 'pulls.list', 'session.open', 'session.events', 'session.earlier', 'session.tally', 'peers.watch', 'peers.list'] as const;
const start = (events: SessionEvent[], over: Partial<Record<CommandName, unknown>> = {}, later: readonly CommandName[] = []) => { // `later`: answered when a case says
  given = {
    'layout.get': { value: null }, 'library.list': NO_ROWS, 'peers.list': { ok: true, revision: 1, readAt: '2026-12-20T10:00:00.000Z', spawner: null, spawned: [] },
    'session.open': { opened: false },
    'session.events': { events, lastSeq: Math.max(-1, ...events.map((event) => event.seq ?? -1)), complete: true },
    ...over,
  };
  fake = fakeClient(Object.fromEntries(NAMES.filter((name) => !later.includes(name)).map((name) => [name, (input: unknown) => (typeof given[name] === 'function' ? (given[name] as (i: unknown) => unknown)(input) : given[name])])));
  window.maws = preloadOf(fake);
};
const mount = async () => {
  render(<QueryClientProvider client={queryClient}><Summary appSessionId={A} /></QueryClientProvider>);
  await act(async () => {});
};
const card = (name: string) => screen.queryByRole('region', { name });
const part = (name: string) => card('Now')!.querySelector<HTMLElement>(`[data-part="${name}"]`);

beforeEach(() => {
  resetPanelStores();
  resetLibrary();
  useCardChoices.setState({ open: new Map() });
  useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)]]), digests: new Map([[A, digest(A)]]) });
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('Now', () => {
  it('says how the last turn ended, and the last words to the person, which go to their row', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('m1', 'mcp__to-human__message', { text: 'The import **works**.' });
    b.result('m1', [{ type: 'text', text: 'sent' }]);
    b.end(['u1']);
    start(b.events);
    await mount();
    await waitFor(() => expect(part('headline')?.textContent).toBe('Finished'));
    expect(part('said')!.textContent).toBe('“The import works.”');
    expect(part('said-at')!.textContent).toMatch(/^Told you /);
    const jump = vi.spyOn(useTranscriptStore.getState(), 'jumpTo');
    await userEvent.click(part('said')!.closest('button')!);
    expect(jump).toHaveBeenCalledWith(A, rowId.toHuman(tool('m1')), expect.objectContaining({ turnId: expect.anything() }));
  });

  it('a conversation that could not be read says so, with a way to read it again, and claims nothing of it', async () => {
    start([], {}, ['session.events']);
    await mount();
    await act(() => fake.fail('session.events', 'the file is not readable'));
    await waitFor(() => expect(within(card('Now')!).getByText(CARDS_COPY.now.unread)).toBeTruthy());
    expect(part('said')).toBeNull();
    expect(part('headline')?.textContent).not.toBe('Nothing run yet');
  });
});

describe('Made', () => {
  const made = () => {
    const b = builder();
    b.turn('u1');
    for (const [id, name] of [['w1', 'findings.md'], ['w2', 'rows.svg'], ['w3', 'main.ts']] as const) {
      b.toolUse(id, 'Write', { file_path: `/work/harbor/${name}`, content: 'x' });
      b.result(id, [{ type: 'text', text: 'ok' }], { structured: { type: 'create', filePath: `/work/harbor/${name}`, content: 'x', structuredPatch: [], originalFile: null } });
    }
    b.end(['u1']);
    return b.events;
  };
  const names = () => [...(card('Made')?.querySelectorAll('[data-made]') ?? [])].map((line) => line.getAttribute('title')?.split('\n')[0].split('/').at(-1));

  it('a library that could not be read is said beside what the conversation gives; no card stands for having made nothing', async () => {
    start(made(), {}, ['library.list']);
    await mount();
    await act(() => fake.fail('library.list', 'the index is closed'));
    await waitFor(() => expect(within(card('Made')!).getByText(CARDS_COPY.made.couldNot)).toBeTruthy());
    expect(names()).toHaveLength(2);
    cleanup();
    resetLibrary();
    for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
    start([]);
    await mount();
    expect(card('Made')).toBeNull();
  });

  // RW10 G13: a launch held from a place on
  it('says that what was made earlier isn’t loaded though nothing here was made, and one press reads until something was, with the pointer on the card', async () => {
    const own = made().map((event, i) => ({ ...event, seq: i + 100, id: `${bareOf(A)}:l:${i + 100}:0` }) as SessionEvent);
    const next = builder();
    next.turn('u2');
    const last = { ...next.events.at(-1)!, seq: 500, id: `${bareOf(A)}:l:500:0` } as SessionEvent;
    let pages = 0;
    start([], {
      'session.open': () => {
        fake.event('session.opened', { appSessionId: bareOf(A), opening: { launchId: 'l', build: 'b', kind: 'first', from: { seq: 500, idx: 0 }, events: [last], light: [], lastSeq: 500, lastIdx: 0, lightThrough: null, short: {} }, rows: [] });
        return { opened: true };
      },
      'session.tally': { tally: null },
      'session.earlier': (input: unknown) => (input as { before: { seq: number } }).before.seq === 0 ? { page: { from: { seq: 0, idx: -1 }, beginning: true, events: [], light: [], lightThrough: null, short: {}, olderMessageKnown: true } } : ({ page: { from: { seq: 100 - pages, idx: 0 }, beginning: (pages += 1) > 4, events: pages === 1 ? own : [], light: [], lightThrough: null, short: {}, olderMessageKnown: true } }),
    });
    await mount();
    await waitFor(() => expect(card('Made')).not.toBeNull());
    expect(names()).toEqual([]);
    await userEvent.click(within(card('Made')!).getByRole('button', { name: 'Load' }));
    await waitFor(() => expect(names().length).toBeGreaterThan(0));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(pages, 'no page after the one that brought some').toBe(1);
  });
});

it('a session it started stands in Background, by its name', async () => {
  const peer = { target: B, machine: machineOf(A), alias: 'suite-runner', worksOn: '212 of 412 tests', state: 'working', released: false, thread: false, local: true, sameMachine: true, firstJoined: '2026-12-20T09:50:00.000Z', spawned: 0 };
  start([], { 'peers.list': { ok: true, revision: 1, readAt: '2026-12-20T10:00:00.000Z', spawner: null, spawned: [peer] } });
  await mount();
  await waitFor(() => expect(card('Background')?.querySelector(`[data-background-row="${B}"]`)?.textContent).toContain('suite-runner212 of 412 tests'));
  expect(within(card('Background')!).getByRole('heading').textContent).toContain('1 running');
});

describe('Pull requests', () => {
  const pulls = [7, 8, 9].map((number) => ({ repository: 'harbor/atlas', number, at: '2026-12-20T10:00:00.000Z' }));
  const stands = (...states: string[]) => pulls.slice(0, states.length).map(({ repository, number }, i) => ({ repository, number, state: states[i] }));
    const lines = () => [...card('Pull requests')!.querySelectorAll('[data-pull]')].map((line) => line.textContent);
  beforeEach(() => useSessions.setState({ records: new Map([[A, record(A, { pullRequests: pulls })]]) }));

  it('each open one says the one thing in its way, those that are over are a count that opens in place', async () => {
    start([], { 'pulls.states': read(stands('merged', 'open', 'closed')), 'pulls.list': read(list([row(8, { title: 'Keep the import whole', checks: 'running' })])) });
    await mount();
    await waitFor(() => expect(lines()).toEqual([expect.stringMatching(/^#8 Keep the import whole.+/)]));
    expect(within(card('Pull requests')!).getByRole('heading').textContent).toContain('1 open');
    await userEvent.click(within(card('Pull requests')!).getByRole('button', { name: '1 merged · 1 closed' }));
    expect(lines()).toHaveLength(3);
  });

  it('what is held of them stays drawn, as of when it was read, once GitHub stops answering: no failure over a row that says its state', async () => {
    let away = false;
    const lost = { value: null, readAt: null, trouble: { kind: 'offline', detail: '', until: null } };
    start([], { 'pulls.states': () => (away ? lost : read(stands('open', 'merged', 'merged'))), 'pulls.list': read(list([row(7, { title: 'Try another parser', checks: 'running' })])) });
    await mount();
    await waitFor(() => expect(lines()).toEqual([expect.stringMatching(/^#7 Try another parser.+/)]));
    away = true;
    act(() => fake.event('pulls.changed', { pulls: null }));
    await waitFor(() => expect(card('Pull requests')!.textContent).toMatch(/As of .*GitHub could not be reached/));
    expect(card('Pull requests')!.textContent).toContain('Try another parser');
    expect(within(card('Pull requests')!).queryByRole('alert')).toBeNull();
  });

  it('GitHub not answering is said, with the numbers it knows and no state it does not', async () => {
    start([], { 'pulls.states': { value: null, readAt: null, trouble: { kind: 'offline', detail: '', until: null } } });
    await mount();
    await waitFor(() => expect(within(card('Pull requests')!).getByText(CARDS_COPY.pulls.couldNot)).toBeTruthy());
    expect(lines()).toEqual(['#9', '#8', '#7'].map((name) => `${name}${CARDS_COPY.pulls.unread}`));
  });
});

it('a limit is said from 80 percent on, by window, and one that has reset since it was read is not', () => {
  const now = Date.parse('2026-12-20T10:00:00.000Z');
  const window = (percent: number, resetsAt = '2026-12-20T12:00:00.000Z') => ({ percent, resetsAt }) as never;
  expect(nearLimits(null, now)).toEqual([]);
  expect(nearLimits({ fiveHour: window(79.4), sevenDay: window(91.2), scoped: [{ model: 'Opus', window: window(80) }] } as never, now).map(({ title, percent }) => [title, percent])).toEqual([[CARDS_COPY.limits.weekly, 91], [CARDS_COPY.limits.model('Opus'), 80]]);
  expect(nearLimits({ fiveHour: window(99, '2026-12-20T09:59:00.000Z'), sevenDay: null, scoped: [] } as never, now)).toEqual([]);
});
