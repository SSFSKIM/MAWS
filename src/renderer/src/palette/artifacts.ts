// Enter on an artifact follows the artifact link’s rule, with the session on screen in the link’s place.
import type { MachineRef } from '@shared/machine/ref';
import { sessionArtifactMachine } from '../artifacts/machines';
import { useLayout } from '../stores/layout';
import { ipc } from '../ipc/client';
import { openArtifactTab, showOpenArtifactTab } from '../library/actions';
import { canShowArtifactInPanel } from '../shell/transfer';
import { openArtifactInPanel } from '../tools/artifacts/ArtifactsTool';

// Interfaces §E's four steps. The last is the case of no session on screen, and of a session on another machine than the
// artifact's, beside whose chat the side column would read the artifact on the wrong machine.
export function openPaletteArtifact(artifactId: string, machine: MachineRef): void {
  const local = ipc.localMachine;
  const session = useLayout.getState().shown;
  // Steps 2 and 3 read the artifact on the machine the session's view reads it on (`sessionArtifactMachine`), so they are
  // taken only when that is the row's machine: a main tab of another machine's artifact with the same id is not reused
  // (Decision Log 16 (iii)), and the side column would read the wrong one.
  if (session !== null && sessionArtifactMachine(session, artifactId, local) === machine) {
    if (showOpenArtifactTab(session, artifactId, undefined, machine)) return;
    if (canShowArtifactInPanel(session)) {
      openArtifactInPanel(session, artifactId, undefined, undefined, machine);
      return;
    }
  }
  openArtifactTab(artifactId, undefined, machine);
}
