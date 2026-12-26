// The loaded line's table (P2-B execution document §5.6): the facts and their freshness (A's observed facts), then what
// the session's availability allows through A's line (`DormantGesture`). `refresh` is A's `useLoadedPlugins().refresh`
// in shape: here it acquires through A's real `loadForRead` over a fake bridge, so the refusal words, "Starting…" and
// the holder's actions come from the session's state as they do in the app.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { Availability } from '@shared/ipc/schema/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { digest, record } from '../../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import type { LoadedPlugins } from '../../sessions/observed';
import { useSessions } from '../../stores/sessions';
import { loadForRead, useReadLoads } from '../read';
import { LoadedLine, type LoadedLineProps, type SessionPlugins } from './LoadedLine';
import type { Reloads } from './reload';
import { REL } from '../../test-support/relative-time';

// P5 O6 M2: the page holds the address; the fake bridge is main, asked and answering with the bare id
const BARE = 'app-line' as AppSessionId;
const ID = at(BARE);
const NOW = Date.parse('2026-10-09T12:00:00Z');
const plugin = (name: string) => ({ name, path: `/cfg/plugins/cache/m/${name}/1.0.0`, source: `${name}@m`, version: '1.0.0' });
const NOW_FACTS: LoadedPlugins = { plugins: [plugin('a'), plugin('b')], errors: [], warnings: [], freshness: { kind: 'now' } };
const LAST: LoadedPlugins = { plugins: [plugin('a'), plugin('b'), plugin('c')], errors: [{ plugin: 'd', type: 'load', message: 'bad manifest', path: null }], warnings: [], freshness: { kind: 'last', at: new Date(NOW - 2 * 86_400_000).toISOString() } };
const RELOADS: Reloads = { reloadMods: () => {}, reloadSkills: () => {}, line: null, failed: false, busy: false, modsUnavailable: null, skillsUnavailable: null };
const READY: AcquireOutcome = { status: 'ready', appSessionId: BARE, launched: true, joined: false };

// what main answers `session.acquire` in a case
let acquire: () => Promise<AcquireOutcome> = async () => READY;
const invoke = vi.fn(async (name: string) => (name === 'session.acquire' ? { ok: true, value: await acquire() } : { ok: true, value: null }));

// A's refresh in shape: acquire for a read, then (ready) reload
const session = (facts: LoadedPlugins): SessionPlugins => ({ ...facts, refresh: () => loadForRead(ID), reload: { line: null, failed: false } });
const withSession = (availability: Availability, over: Partial<SessionRecord> = {}) =>
  useSessions.setState({ records: new Map([[ID, record(ID, { directory: '/work/gone', ...over })]]), digests: new Map([[ID, digest(ID, { availability })]]) });

beforeEach(() => {
  acquire = async () => READY;
  window.maws = { localMachine: TEST_MACHINE, invoke, on: () => () => {}, pathForFile: () => '' } as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  useSessions.setState({ records: new Map(), digests: new Map(), engine: new Map() });
  useReadLoads.setState({ loads: new Map() });
  delete (window as { maws?: unknown }).maws;
});

const line = (props: Partial<LoadedLineProps>, availability: Availability = props.availability ?? 'resumable') => {
  if (!useSessions.getState().records.has(ID)) withSession(availability);
  render(<LoadedLine appSessionId={ID} availability={availability} loaded={session(LAST)} reloads={null} onShowLoaded={() => {}} now={NOW} {...props} />);
  return document.querySelector<HTMLElement>('[data-plugins-loaded]')!;
};

describe('the loaded line', () => {
  it('archived: the facts and the state in words, no Refresh; a missing directory names it and lets Refresh try again', () => {
    withSession('archived', { archived: true });
    line({ availability: 'archived' });
    expect(screen.getByText('Archived · unarchive it to continue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start the session to refresh this' })).toBeNull();
    cleanup();
    withSession('missing_directory');
    const el = line({ availability: 'missing_directory' });
    expect(screen.getByText('Directory not found: /work/gone')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start the session to refresh this' })).toBeTruthy(); // main forgets the state at the next attempt
    expect(el.textContent).toContain(`as of ${REL.ago(2, 'day')}`);
  });

  it('a still-pending Refresh keeps its spinner once the process is ready, until its outcome lands', async () => {
    let answer: (outcome: AcquireOutcome) => void = () => {};
    acquire = () => new Promise((resolve) => (answer = resolve));
    withSession('resumable');
    const loaded = session(LAST);
    const props: LoadedLineProps = { appSessionId: ID, availability: 'resumable', loaded, reloads: null, onShowLoaded: () => {}, now: NOW };
    const view = render(<LoadedLine {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start the session to refresh this' }));
    view.rerender(<LoadedLine {...props} availability="usable" loaded={{ ...loaded, ...NOW_FACTS }} reloads={RELOADS} />);
    expect(await screen.findByRole('progressbar', { name: 'Starting…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload plugins' })).toBeNull();
    await act(async () => answer(READY));
    expect(screen.queryByRole('progressbar', { name: 'Starting…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload plugins' })).toBeTruthy();
  });
});
