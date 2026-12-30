// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M4; Interfaces §E; decisions 21 and
// 22): ⌘K's artifacts. The search asks `library.list` with the query of this Mac and of each machine the conversation
// search asks, and keeps the machines that answered; Enter follows the artifact link's rule with the session on screen in
// the link's place, in four steps.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { tabId } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { ARTIFACTS_TOOL_ID } from '@shared/maws/panes';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { artifactMachineOf, resetArtifactMachines } from '../artifacts/machines';
import { openArtifactTab } from '../library/actions';
import { registerPanelTool, resetPanelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { resetShellStores } from '../test-support/shell-stores';
import { artifactId } from '../test-support/remote-artifacts';
import { artifactsTool } from '../tools/artifacts/ArtifactsTool';
import { openPaletteArtifact } from './artifacts';

// Interfaces §E's four steps, one case each.
describe('Enter on an artifact', () => {
  const A = at('app-a' as AppSessionId);
  const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  const DOC = artifactId(1);
  const artifactTab = (id: string, machine: MachineRef) => tabId({ kind: 'artifact', artifactId: id, machine });
  const sessionOnScreen = (id: AppSessionId) => useLayout.getState().openTab({ kind: 'session', appSessionId: id });
  const besideTheChat = (id: AppSessionId) => {
    const tab = useLayout.getState().panelBySession.get(id)?.tabs.find((t) => t.toolId === ARTIFACTS_TOOL_ID);
    return tab ? useLayout.getState().panelParams[tab.id] ?? null : null;
  };
  const mainArtifacts = () => allTabs(useLayout.getState().main).filter((t) => t.kind === 'artifact').map((t) => t.id);

  beforeEach(() => {
    resetShellStores();
    resetPanelHost();
    resetArtifactMachines();
  });

  it('does not record a copy simply because the palette opened it', () => {
    openPaletteArtifact(DOC, OTHER_MACHINE);
    expect(artifactMachineOf(DOC)).toBeNull();
    openPaletteArtifact(DOC, TEST_MACHINE);
    expect(artifactMachineOf(DOC)).toBeNull(); // this Mac's
  });

  it('with a session on screen, brings forward the main tab of its space that already shows it; once there is none, opens it beside the chat', () => {
    registerPanelTool(artifactsTool);
    sessionOnScreen(A);
    openArtifactTab(DOC);
    useLayout.getState().activateTab(`session:${A}`);
    openPaletteArtifact(DOC, TEST_MACHINE);
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTab(DOC, TEST_MACHINE));
    expect(mainArtifacts()).toEqual([artifactTab(DOC, TEST_MACHINE)]);
    expect(besideTheChat(A)).toBeNull();
    useLayout.getState().closeTab(artifactTab(DOC, TEST_MACHINE)); // the control: with no such tab, the side column takes it
    sessionOnScreen(A);
    openPaletteArtifact(DOC, TEST_MACHINE);
    expect(besideTheChat(A)).toEqual({ target: DOC, machine: TEST_MACHINE });
  });

  // Decision Log 16 (iii): step 2 reuses a main tab only when it shows this artifact on the row's machine
  it('does not bring forward a main tab of another machine’s artifact with the same id; that machine’s own row does', () => {
    registerPanelTool(artifactsTool);
    sessionOnScreen(REMOTE);
    openArtifactTab(DOC, undefined, OTHER_MACHINE); // the remote session's machine shows an artifact of the same id
    useLayout.getState().activateTab(`session:${REMOTE}`);
    openPaletteArtifact(DOC, TEST_MACHINE);
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTab(DOC, TEST_MACHINE));
    expect(mainArtifacts().sort()).toEqual([artifactTab(DOC, OTHER_MACHINE), artifactTab(DOC, TEST_MACHINE)].sort());
    expect(besideTheChat(REMOTE)).toBeNull();
    sessionOnScreen(REMOTE);
    openPaletteArtifact(DOC, OTHER_MACHINE); // the control: the row of the tab's own machine brings it forward
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTab(DOC, OTHER_MACHINE));
    expect(besideTheChat(REMOTE)).toBeNull();
  });

  it('otherwise opens a main tab on the artifact’s machine: no session on screen, or a session on another machine than the artifact’s', () => {
    openPaletteArtifact(DOC, TEST_MACHINE); // no tool registered, no session on screen
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTab(DOC, TEST_MACHINE));
    registerPanelTool(artifactsTool);
    sessionOnScreen(REMOTE);
    const HERE = artifactId(2);
    openPaletteArtifact(HERE, TEST_MACHINE); // beside the remote session's chat the side column would read it on its machine
    expect(activeTab(useLayout.getState().main)?.id).toBe(artifactTab(HERE, TEST_MACHINE));
    expect(besideTheChat(REMOTE)).toBeNull();
    sessionOnScreen(REMOTE);
    openPaletteArtifact(artifactId(3), OTHER_MACHINE); // the control: on the session's machine it goes beside the chat
    expect(besideTheChat(REMOTE)).toEqual({ target: artifactId(3), machine: OTHER_MACHINE });
  });
});
