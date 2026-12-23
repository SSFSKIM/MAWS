// The Artifacts tool's record view (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M5; Decision Log 8, 15): one
// artifact in its kind's registered `Panel`, through the same body as an `artifact` main tab (`ArtifactView`: the
// library's row, the host's word while the index catches up, a kind with no editor yet, a gone artifact), under a bar
// with Back and Open in its own tab. The editor's own X32 header shows above the panel tab; both are the
// surface's, so they sit in the body rather than in the editor's registration. The editor's state is the tab's (the
// registry's hold), given back by the tool state at Back, at a re-target and when the instance goes; Back and a
// re-target ask the editor's closeGuard first. Open in its own tab (P3-F wave S, F16; the owner's obs 7) moves the
// artifact out of the tool into a main tab with its editor's state, so its guard has nothing to ask
// (`shell/transfer.ts`, `openRecordInTab`).
import type { MachineRef } from '@shared/machine/ref';
import { ChevronLeftIcon } from '../../app/IconButton';
import { NamedGlyph } from '../../ui/glyph';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../../ui/tip';
import { ArtifactView } from '../../library/ArtifactTab';
import type { EditorHostScope } from '../../panel/editor-host';
import { usePanelHost } from '../../panel/host';
import { SPACE_COPY } from '../../shell/copy';
import { openRecordInTab } from '../../shell/transfer';
import { ARTIFACTS_TOOL_COPY } from './copy';

const bar = `h-7 shrink-0 rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 ${UNAVAILABLE_LOOK}`;

export function ArtifactRecordView({ artifactId, machine, scope, visible, onBack }: { artifactId: string; machine: MachineRef; scope: EditorHostScope; visible: boolean; onBack(): void }) {
  const closing = usePanelHost((s) => s.closing.has(scope.tabId));
  return (
    <div data-artifact-record={artifactId} className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-1 py-0.5">
        {/* the word cut (T556): Back is a left chevron, "Back to list" its name and tooltip */}
        <NamedGlyph label={ARTIFACTS_TOOL_COPY.back} onClick={onBack}>
          <ChevronLeftIcon className="size-4" />
        </NamedGlyph>
        <span className="flex-1" />
        {/* greyed, it keeps Tab and says why (board ticket 815) */}
        <UnavailableButton reason={closing ? SPACE_COPY.closing : null}>
          <button type="button" onClick={() => void openRecordInTab(scope.tabId)} className={bar}>
            {ARTIFACTS_TOOL_COPY.ownTab}
          </button>
        </UnavailableButton>
      </div>
      <div className="min-h-0 flex-1">
        <ArtifactView artifactId={artifactId} machine={machine} scope={scope} visible={visible} />
      </div>
    </div>
  );
}
