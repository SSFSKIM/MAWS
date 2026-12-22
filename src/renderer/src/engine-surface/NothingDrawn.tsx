// A place whose mod drew nothing (mod client repair, U3): that it has not, and why where somebody said: the ask that
// failed, a drawing MAWS could not read, the mod's load issue, else its last log line under that name. The engine keeps
// some reasons to its own debug log (a hook that threw), so often there is none, and none is made up.
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import { PANE_COPY, REASON_COPY } from './copy';
import { useSessions } from '../stores/sessions';
import { lastLogOf, useModSaid } from './mod-said';
import { useSurfaceHooked } from './site';
import type { SiteAnswer } from './registry';

// The engine's own report of the plugin's load (`system/init`), which may name it with its marketplace (`name@market`).
function loadIssue(status: EngineSessionStatus | undefined, plugin: string): string | null {
  const of = (issues: readonly { plugin: string; message: string }[] | undefined) => issues?.find((issue) => issue.plugin === plugin || issue.plugin.split('@')[0] === plugin);
  const error = of(status?.pluginErrors);
  if (error) return REASON_COPY.loadIssue('error', error.message);
  const warning = of(status?.pluginWarnings);
  return warning ? REASON_COPY.loadIssue('warning', warning.message) : null;
}

/** For a pane's body while nothing is drawn in it. */
export function PaneNothingDrawn({ appSessionId, plugin, answer }: { appSessionId: AppSessionId | null; plugin: string; answer: SiteAnswer | null }) {
  const said = useModSaid((s) => (appSessionId === null ? undefined : s.get(appSessionId)));
  const issue = useSessions((s) => loadIssue(appSessionId === null ? undefined : s.engine.get(appSessionId), plugin));
  const log = lastLogOf(said, plugin);
  const why =
    answer?.failed !== undefined ? REASON_COPY.failed(answer.failed)
    : answer?.hooked && answer.tree === null ? REASON_COPY.unreadable
    : issue !== null ? issue
    : log !== null ? REASON_COPY.log(log)
    : null;
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center">
      <p className="m-0 text-ui text-fg-muted">{PANE_COPY.notDrawn(plugin)}</p>
      {why !== null && <p data-reason="" className="m-0 max-w-full text-ui-sm break-words whitespace-pre-line text-fg-faint">{why}</p>}
    </div>
  );
}

/** For the band's place: a line only where mods are known to draw in it and the ask failed; a band that is empty by choice says nothing. */
export function BandNothingDrawn({ appSessionId, answer }: { appSessionId: AppSessionId; answer: SiteAnswer | null }) {
  const hooked = useSurfaceHooked(appSessionId, 'AbovePrompt');
  if (hooked !== true || !answer?.hooked) return null;
  const why = answer.failed ?? (answer.tree === null ? REASON_COPY.unreadable : null);
  return why === null ? null : <p role="status" data-reason="" className="m-0 truncate px-3 text-ui-sm text-fg-faint" title={why}>{REASON_COPY.band(why)}</p>;
}
