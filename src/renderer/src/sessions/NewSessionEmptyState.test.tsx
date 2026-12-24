import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import { project, record } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { ID, intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { NewSessionEmptyState } from './NewSessionEmptyState';
import { useRemoteSpawn } from './remote-spawn';
import { useSetup } from './store';
import { currentSet } from '../stores/layout-model';

const P = 'p1' as ProjectId;
const hasTab = (id = ID) => currentSet(useLayout.getState().main).panes.some((p) => p.tabs.some((t) => t.kind === 'session' && t.appSessionId === id));
const A = at(ID); // a restored tab's id is an address: its machine's records decide whether it is gone

beforeEach(() => {
  resetShellStores();
  resetSetupStore();
  useSessions.setState({ projects: new Map([[P, project('p1', 0, { name: 'maws' })]]) });
  useLayout.getState().openTab({ kind: 'session', appSessionId: ID });
  useMachines.setState({ loaded: new Set([TEST_MACHINE]) });
});
afterEach(() => {
  cleanup();
  useRemoteSpawn.getState().choose(ID, null);
});

describe('the unstarted empty state', () => {
  it('names the actual target, not the inherited project after choosing a different machine', () => {
    putIntent(intent({ projectId: P }));
    render(<NewSessionEmptyState appSessionId={ID} />);
    expect(screen.getByRole('heading', { level: 1, name: 'New chat in maws' })).toBeTruthy();
    const other = { machine: OTHER_MACHINE, name: 'studio', checkout: null, key: null };
    act(() => useRemoteSpawn.getState().choose(ID, other));
    expect(screen.getByRole('heading').textContent).not.toContain('maws');
    act(() => useRemoteSpawn.getState().choose(ID, { ...other, checkout: '/work/reader', label: 'Reader' }));
    expect(screen.getByRole('heading', { name: 'New chat in Reader' })).toBeTruthy();
  });

  // 2026-10-31: an upgrade's mawsd restart answered the record snapshot host_unavailable; a started session's tab is kept
  it('waits for its machine’s records before deciding', () => {
    useMachines.setState({ loaded: new Set() });
    useLayout.getState().openTab({ kind: 'session', appSessionId: A });
    render(<NewSessionEmptyState appSessionId={A} />);
    expect(hasTab(A)).toBe(true);
    act(() => useMachines.getState().setLoaded(TEST_MACHINE));
    expect(hasTab(A)).toBe(false);
  });

  it('keeps a tab this window opened while its intent is on its way, and one whose record exists', () => {
    useSessions.getState().addUnstarted(ID, { projectId: P, createdAt: '2026-09-29T10:00:00.000Z' });
    const { unmount } = render(<NewSessionEmptyState appSessionId={ID} />);
    expect(hasTab()).toBe(true);
    unmount();
    act(() => useSessions.setState({ unstarted: new Map(), records: new Map([[ID, record(ID)]]) }));
    render(<NewSessionEmptyState appSessionId={ID} />);
    expect(hasTab()).toBe(true);
  });

  it('waits for the intent snapshot before deciding', () => {
    useSetup.setState({ loaded: false });
    render(<NewSessionEmptyState appSessionId={ID} />);
    expect(hasTab()).toBe(true);
  });
});
