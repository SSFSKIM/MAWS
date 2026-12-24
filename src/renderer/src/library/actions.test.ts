// The library's actions (the P3-L execution document, M3): opening an artifact reveals the main area and opens, or
// activates, its one tab. The writes are `Library.test.tsx`'s.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, tabId } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { artifactMachineOf, resetArtifactMachines } from '../artifacts/machines';
import { ipc } from '../ipc/client';
import { surfaceTabs } from '../panel/surface-model';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { HOME, spaceKeyOf, type SpaceKey } from '../stores/spaces';
import { installFakeMain, ok } from '../test-support/code';
import { resetShellStores } from '../test-support/shell-stores';
import { resetOpenRequests, useOpenRequest } from '../tools/artifacts/viewers/requests';
import { openArtifactTab, showOpenArtifactTab } from './actions';

const A = '00000000-0000-4000-8000-000000000001';
const artifact = { id: A, kind: 'document', title: 'Notes', createdBy: { kind: 'human' }, createdAt: 1, updatedAt: 1, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 0 };

beforeEach(() => resetShellStores());

describe('opening an artifact', () => {
  it('opens its one tab in the current set, docking a maximized panel first; opening it again activates it', () => {
    useLayout.setState({ regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, maximized: true } } });
    openArtifactTab(A);
    expect(useLayout.getState().regions.panel.maximized).toBe(false);
    expect(activeTab(useLayout.getState().main)).toEqual({ id: `artifact:${TEST_MACHINE}:${A}`, kind: 'artifact', artifactId: A, machine: TEST_MACHINE, pinned: false });
    useLayout.getState().openTab({ kind: 'diagnostics' });
    openArtifactTab(A);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`artifact:${TEST_MACHINE}:${A}`);
    expect(allTabs(useLayout.getState().main).filter((t) => t.kind === 'artifact')).toHaveLength(1);
  });

  // session tabs, 2026-12-22: one artifact may be open in several spaces, each tab an editor of its own
  it('asks the tab of the space it opens in, and no other tab of the artifact; two opens wait side by side, and one goes with its tab', () => {
    resetOpenRequests();
    const S1 = addressOf(TEST_MACHINE, 'app-one') as AppSessionId;
    const S2 = addressOf(TEST_MACHINE, 'app-two') as AppSessionId;
    const asked = (space: SpaceKey) => renderHook(() => useOpenRequest(A, TEST_MACHINE, { surface: 'main', space, tabId: `artifact:${TEST_MACHINE}:${A}` })).result;
    const [home, one, two] = [asked(HOME), asked(spaceKeyOf(S1)), asked(spaceKeyOf(S2))];
    act(() => useLayout.getState().goTo(S1));
    act(() => openArtifactTab(A)); // the one in front, whose editor is mounted
    act(() => openArtifactTab(A, { block: 'b7' }, TEST_MACHINE, S2));
    expect([home.current, one.current, two.current?.location]).toEqual([null, null, { block: 'b7' }]);
    act(() => openArtifactTab(A, { block: 'b1' }));
    expect([one.current?.location, two.current?.location]).toEqual([{ block: 'b1' }, { block: 'b7' }]);
    act(() => useLayout.getState().closeTab(`artifact:${TEST_MACHINE}:${A}`, { at: S2 }));
    expect([one.current?.location, two.current]).toEqual([{ block: 'b1' }, null]);
  });
});

// UX wave U6d (card C5, "Show that tab"; decisions 1 to 3): a mention's click shows the main tab that already shows the
// artifact, looked for on the machine the side column would read it on, and else does nothing and answers false
describe('showing the main tab that already shows an artifact', () => {
  const LOCAL_SESSION = addressOf(TEST_MACHINE, 'app-local') as AppSessionId;
  const REMOTE_SESSION = addressOf(OTHER_MACHINE, 'app-remote') as AppSessionId;
  const artifactTabOn = (machine: string) => `artifact:${machine}:${A}`;
  beforeEach(() => useLayout.getState().goTo(LOCAL_SESSION)); // the mention's session is shown, its tabs in its space
  afterEach(() => resetArtifactMachines());

  it('asks the tab’s editor for the place the link names; with none, asks nothing', () => {
    resetOpenRequests();
    openArtifactTab(A);
    const asked = renderHook(() => useOpenRequest(A, TEST_MACHINE, { surface: 'main', space: spaceKeyOf(LOCAL_SESSION), tabId: tabId({ kind: 'artifact', artifactId: A, machine: TEST_MACHINE }) }));
    const other = renderHook(() => useOpenRequest(A, OTHER_MACHINE, { surface: 'main', space: spaceKeyOf(LOCAL_SESSION), tabId: tabId({ kind: 'artifact', artifactId: A, machine: OTHER_MACHINE }) }));
    act(() => void showOpenArtifactTab(LOCAL_SESSION, A));
    expect(asked.result.current).toBeNull();
    act(() => void showOpenArtifactTab(LOCAL_SESSION, A, { block: 'b7' }));
    expect(asked.result.current).toMatchObject({ artifactId: A, at: 'latest', location: { block: 'b7' } });
    expect(other.result.current, 'the other machine’s copy does not take the place').toBeNull();
  });

  it('for a session on another machine looks for that machine’s tab, and takes no tab of the same id on another machine', () => {
    useLayout.getState().goTo(REMOTE_SESSION);
    openArtifactTab(A); // this Mac's
    expect(showOpenArtifactTab(REMOTE_SESSION, A)).toBe(false);
    openArtifactTab(A, undefined, OTHER_MACHINE);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    expect(showOpenArtifactTab(REMOTE_SESSION, A)).toBe(true);
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTabOn(OTHER_MACHINE));
  });

  it('for this Mac’s session uses the unique confirmed peer, else looks on this Mac', async () => {
    installFakeMain((name) => name === 'artifacts.get' ? ok({ artifact }) : ok());
    await ipc.invoke('artifacts.get', { artifactId: A }, { machine: OTHER_MACHINE });
    openArtifactTab(A, undefined, OTHER_MACHINE);
    openArtifactTab(A, undefined, TEST_MACHINE);
    expect(showOpenArtifactTab(LOCAL_SESSION, A), 'only a remote copy is known').toBe(true);
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTabOn(OTHER_MACHINE));
    await ipc.invoke('artifacts.get', { artifactId: A }, { machine: TEST_MACHINE });
    const BARE = 'app-bare' as AppSessionId;
    useLayout.getState().goTo(BARE);
    openArtifactTab(A, undefined, OTHER_MACHINE);
    openArtifactTab(A, undefined, TEST_MACHINE);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    expect(showOpenArtifactTab(BARE, A)).toBe(true);
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTabOn(TEST_MACHINE));
  });

  // session tabs, 2026-12-22 (Binding 1 and 2): an artifact can be open in two spaces, and each session has its own tab of it
  it('takes no tab of the artifact in another session’s space, and shows one in the right sidebar where it stands', () => {
    openArtifactTab(A);
    const elsewhere = addressOf(TEST_MACHINE, 'app-elsewhere') as AppSessionId;
    expect(showOpenArtifactTab(elsewhere, A)).toBe(false);
    expect(useLayout.getState().shown).toBe(LOCAL_SESSION);

    useLayout.getState().moveTo(artifactTabOn(TEST_MACHINE), { place: 'side' });
    useLayout.getState().setPanel({ collapsed: true });
    expect(showOpenArtifactTab(LOCAL_SESSION, A)).toBe(true);
    expect(allTabs(useLayout.getState().main).map((t) => t.kind), 'not moved, no second one').toEqual(['session']);
    expect(surfaceTabs(useLayout.getState(), LOCAL_SESSION).map((tab) => tab.id)).toEqual([artifactTabOn(TEST_MACHINE)]);
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
  });
});


it('a bare open that guesses local does not mask a later confirmed peer copy', async () => {
  installFakeMain((name) => name === 'artifacts.get' ? ok({ artifact }) : ok());
  openArtifactTab(A);
  await ipc.invoke('artifacts.get', { artifactId: A }, { machine: OTHER_MACHINE });
  openArtifactTab(A);
  expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'artifact', artifactId: A, machine: OTHER_MACHINE });
});

// The branch's third review: a bare link (no source machine) for an id the window has no copy of on record reuses the one
// machine's tab the strip already holds for it (a tab restored at launch), without taking that tab as a confirmed copy.
describe('a bare link with no route hint', () => {
  beforeEach(() => resetArtifactMachines()); // the cases above leave copies on record
  afterEach(() => resetArtifactMachines());

  it('reuses the strip’s one restored tab of the id on another machine, and records no route', () => {
    useLayout.getState().openTab({ kind: 'artifact', artifactId: A, machine: OTHER_MACHINE });
    useLayout.getState().openTab({ kind: 'diagnostics' });
    openArtifactTab(A);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`artifact:${OTHER_MACHINE}:${A}`);
    expect(allTabs(useLayout.getState().main).filter((t) => t.kind === 'artifact')).toHaveLength(1);
    expect(artifactMachineOf(A)).toBeNull();
  });

  it('opens this Mac’s copy when the strip holds tabs of the id on more than one machine', () => {
    useLayout.getState().openTab({ kind: 'artifact', artifactId: A, machine: OTHER_MACHINE });
    useLayout.getState().openTab({ kind: 'artifact', artifactId: A, machine: TEST_MACHINE });
    useLayout.getState().openTab({ kind: 'diagnostics' });
    openArtifactTab(A);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`artifact:${TEST_MACHINE}:${A}`);
  });
});
