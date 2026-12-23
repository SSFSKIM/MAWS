import type { AppSessionId } from '@shared/graph/ids';
import { FRESHNESS, useRestingContext } from '../../sessions/observed';
import { openComposerWidget, useComposerStore } from '../../stores/composer';
import { useLaneAContext } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
import { CONTEXT_POPOVER } from '../../statusline/copy';
import { tokens } from '../../statusline/format';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../../ui/tip';
import { num } from '../../widgets/parts';
import { FloatingCard, type CardFold } from './FloatingCard';
import { actionClass } from './Section';
import { Sources, useHasSources } from './Sources';
const sessionsStore = readable(useSessions); // perf-under-load M7: the store as `useWhileShown` reads it

// UX wave U8b (O-10): Details… alone under the figures (compaction is the composer's /compact, and running work has its
// own cards), and a Sources part only while there is a source to list. A session that reported nothing
// has no card; a session not running says how old its reading
// is, "as of 2h ago", and nothing when that is not known (P55). Details… says what it opens in its tooltip; greyed, it
// keeps the keyboard and its reason is the tooltip and the description (ticket 815; Connectors' buttons alike).
const DETAILS = `${actionClass} ${UNAVAILABLE_LOOK} aria-disabled:border-transparent`;
const DETAILS_UNAVAILABLE = 'Open the session to inspect its context';

export function Context({ appSessionId, directory, fold }: { appSessionId: AppSessionId; directory: string; fold: CardFold }) {
  // perf-under-load M7 (board 951): the samples hold still while the card is not shown, and are read once on return
  const live = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId)?.process === 'ready');
  const sampled = useWhileShown(sessionsStore, (s) => s.digests.get(appSessionId)?.context ?? null);
  const resting = useRestingContext(appSessionId, { enabled: !live, sampled });
  // a terminal session's is what its engine says through the bridge, as the composer's ring draws it (ContextRing.tsx); its
  // tokens alone while the window in force is not known
  const bridged = useLaneAContext(appSessionId);
  const driven = live ? null : bridged;
  const said = driven ?? resting;
  const figures = said ? (said.window ? { totalTokens: said.totalTokens, ...said.window } : null) : live ? sampled : null;
  const at = driven ? null : (resting?.at ?? null);
  const hasComposer = useComposerStore((s) => !!s.focusTargets.get(appSessionId)?.openWidget);
  const detailsTip = hasComposer ? 'Context breakdown' : DETAILS_UNAVAILABLE;
  if (said === null && figures === null) return null; // nothing reported it: no card, and no dash
  const last = live || driven ? '' : ' · last';
  return (
    <FloatingCard title="Context" summary={figures ? `${Math.round(figures.percent)}% of ${tokens(figures.maxTokens)}${last}` : `${tokens(said!.totalTokens)} tokens${last}`} {...fold}>
      {figures ? (
        <>
          <span aria-hidden className="block h-[3px] overflow-hidden rounded-full bg-bg-active"><span className="block h-full rounded-full bg-border-strong" style={{ width: `${Math.min(100, Math.round(figures.percent))}%` }} /></span>
          <p>{num(figures.totalTokens)} of {num(figures.maxTokens)} tokens</p>
          {figures.autoCompactThreshold !== null && <p className="text-ui-sm text-fg-muted">Autocompacts at {num(figures.autoCompactThreshold)} tokens</p>}
        </>
      ) : (
        <p>{CONTEXT_POPOVER.used(num(said!.totalTokens))}</p>
      )}
      {at !== null && <p className="text-ui-sm text-fg-muted">{FRESHNESS.asOf(at)}</p>}
      <div className="flex flex-wrap gap-1.5">
        <Tip content={detailsTip} description={detailsTip} {...unavailableClickProps(hasComposer ? null : DETAILS_UNAVAILABLE)}>
          <button type="button" className={DETAILS} onClick={() => openComposerWidget(appSessionId, 'context', '')}>Details…</button>
        </Tip>
      </div>
      <SourcesPart appSessionId={appSessionId} directory={directory} />
    </FloatingCard>
  );
}

// Mounted with the opened card only, so a folded card reads nothing of the transcript's sources.
function SourcesPart({ appSessionId, directory }: { appSessionId: AppSessionId; directory: string }) {
  return useHasSources(appSessionId) ? <Sources appSessionId={appSessionId} directory={directory} embedded /> : null;
}
