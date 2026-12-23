import type { AppSessionId } from '@shared/graph/ids';
import { FRESHNESS, useObservedFacts } from '../../sessions/observed';
import { openComposerWidget, useComposerStore } from '../../stores/composer';
import { contextOfUsage, useLaneAUsage } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
import { tokens } from '../../statusline/format';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../../ui/tip';
import { num } from '../../widgets/parts';
import { FloatingCard, type CardFold } from './FloatingCard';
import { actionClass } from './Section';
import { Sources, useHasSources } from './Sources';
const sessionsStore = readable(useSessions); // perf-under-load M7: the store as `useWhileShown` reads it

// UX wave U8b (O-10): Details… alone under the figures (compaction is the composer's /compact, and running work has its
// own cards), and a Sources part only while there is a source to list. The word cut: a session that reported nothing
// leaves the heading's summary empty (P52) and the figure a dash (P174); a session not running says how old its reading
// is, "as of 2h ago", and nothing when that is not known (P55). Details… says what it opens in its tooltip; greyed, it
// keeps the keyboard and its reason is the tooltip and the description (ticket 815; Connectors' buttons alike).
const DETAILS = `${actionClass} ${UNAVAILABLE_LOOK} aria-disabled:border-transparent`;
const DETAILS_UNAVAILABLE = 'Open the session to inspect its context';

export function Context({ appSessionId, directory, fold }: { appSessionId: AppSessionId; directory: string; fold: CardFold }) {
  // perf-under-load M7 (board 951): the samples hold still while the card is not shown, and are read once on return
  const live = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId)?.process === 'ready');
  const sampled = useWhileShown(sessionsStore, (s) => s.digests.get(appSessionId)?.context ?? null);
  const observed = useObservedFacts(appSessionId, { enabled: !live }).facts?.contextUsage ?? null;
  const usage = live ? sampled : (observed?.value ?? sampled);
  // a terminal session's bridge reports the live fill, as the composer's ring draws it (ContextRing.tsx), with no token count
  const bridged = contextOfUsage(useLaneAUsage(appSessionId));
  const driven = live ? null : bridged;
  const hasComposer = useComposerStore((s) => !!s.focusTargets.get(appSessionId)?.openWidget);
  const detailsTip = hasComposer ? 'Context breakdown' : DETAILS_UNAVAILABLE;
  const shown = driven ?? usage;
  if (shown === null) return null; // nothing reported it: no card, and no dash
  return (
    <FloatingCard title="Context" summary={`${Math.round(shown.percent)}% of ${tokens(shown.maxTokens)}${driven || live ? '' : ' · last'}`} {...fold}>
      <span aria-hidden className="block h-[3px] overflow-hidden rounded-full bg-bg-active"><span className="block h-full rounded-full bg-border-strong" style={{ width: `${Math.min(100, Math.round(shown.percent))}%` }} /></span>
      {driven ? (
        <p>{Math.round(driven.percent)}% of {tokens(driven.maxTokens)} used</p>
      ) : (
        <>
          <p>{num(usage!.totalTokens)} of {num(usage!.maxTokens)} tokens</p>
          {usage!.autoCompactThreshold !== null && <p className="text-ui-sm text-fg-muted">Autocompacts at {num(usage!.autoCompactThreshold)} tokens</p>}
          {!live && observed && <p className="text-ui-sm text-fg-muted">{FRESHNESS.asOf(observed.at)}</p>}
        </>
      )}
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
