// The toolbar's context ring (W2, C3; §5.4 and §5.5 as amended 2026-10-01, after Claude Desktop's chin): how much of the
// model's window the session fills, from the digest's `get_context_usage` sample (C3 takes one at ready and after every
// turn), amber once it reaches the autocompact threshold. Its popover is the context window's own: the engine's full
// reading on open, the threshold, and Compact. Per session only: no account windows and no cost (those are the top
// bar's, W6, and Session info's). A session with no record yet has no ring.
// P2-A (X17): with no live process, the ring draws the last reading the engine host kept for the session, its title
// saying when ("Last reading, 3 hours ago"), else the digest's sample; reading it starts nothing.
import { Popover } from 'radix-ui';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { FRESHNESS, useDrivenContext, useRestingContext } from '../../sessions/observed'; // P2-A
import { ContextPopoverBody } from '../../statusline/ContextPopover';
import { tokens } from '../../statusline/format';
import { useTerminalRecords } from '../../lane-a/terminal-records';
import { useSessions } from '../../stores/sessions';
import { Tip } from '../../ui/tip';
import { CHIP, focusPopoverItself } from './chip-style';
import { useOpenWhileShown } from './draft-shown';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

const CONTENT = 'z-50 w-80 max-h-[var(--radix-popover-content-available-height)] overflow-auto rounded-md border border-border-strong bg-bg-overlay text-ui text-fg';
const R = 6;
const CIRCUMFERENCE = 2 * Math.PI * R;

type Context = { percent: number; maxTokens: number; autoCompactThreshold: number | null };

// The ring's words: the percent of the window in force, as the engine's `/context` counts it (its window is where
// auto-compact makes it end, not the most the model can hold), and whether the autocompact threshold is reached. `used`:
// the tokens, said alone while the window is not known.
export function contextRingOf(context: Context | null, used: number | null = null): { percent: number | null; near: boolean; label: string } {
  if (!context && used !== null) return { percent: null, near: false, label: `Context window · ${tokens(used)} tokens used` };
  if (!context) return { percent: null, near: false, label: 'Context window · no reading yet' };
  const percent = Math.max(0, Math.min(100, Math.round(context.percent)));
  const threshold = context.autoCompactThreshold;
  const near = threshold !== null && context.maxTokens > 0 && context.percent >= (threshold / context.maxTokens) * 100;
  return { percent, near, label: `Context window ${percent}% full of ${tokens(context.maxTokens)}${near ? ' · autocompacts soon' : ''}` };
}

export function ContextRing({ appSessionId }: { appSessionId: AppSessionId }) {
  const own = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId) ?? null);
  const theirs = useTerminalRecords((s) => s.sessions.get(appSessionId)?.record ?? null); // a terminal's on another machine
  const record = own ?? theirs;
  return record ? <Ring record={record} /> : null;
}

function Ring({ record }: { record: SessionRecord }) {
  const appSessionId = record.appId;
  const sampled = useWhileShown(sessionsStore, (s) => s.digests.get(appSessionId)?.context ?? null);
  const live = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId)?.process === 'ready');
  // P2-A: not live, the last reading the host kept, dated. It is never older than the digest's sample (the recorder
  // writes every sample the digest folds), which carries no time; the digest's stands only when the host kept none.
  const resting = useRestingContext(appSessionId, { enabled: !live, sampled });
  const [open, setOpen] = useOpenWhileShown();
  const driven = useDrivenContext(appSessionId); // P5 O9 M5
  const shown = live ? null : (driven ?? resting);
  const ring = shown ? contextRingOf(shown.window, shown.totalTokens) : contextRingOf(live ? sampled : null);
  const at = live || driven ? null : (resting?.at ?? null);
  const label = at !== null ? `${ring.label} · ${FRESHNESS.lastReading(at)}` : ring.label;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {/* board ticket 815: the ring's words are its name and its tooltip, which keyboard focus opens */}
      <Tip content={label}>
        <Popover.Trigger aria-label={label} data-context-ring={ring.percent ?? ''} className={`${CHIP} w-7.5 shrink-0 justify-center`}>
          <svg aria-hidden viewBox="0 0 16 16" className="size-4 -rotate-90">
            <circle cx="8" cy="8" r={R} fill="none" className="stroke-border-strong" strokeWidth="2" />
            {ring.percent !== null && ring.percent > 0 && (
              <circle
                cx="8"
                cy="8"
                r={R}
                fill="none"
                className={ring.near ? 'stroke-warning' : 'stroke-fg-muted'}
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={`${(ring.percent / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              />
            )}
          </svg>
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content aria-label="Context window" side="top" align="end" sideOffset={6} collisionPadding={8} onOpenAutoFocus={focusPopoverItself} className={CONTENT}>
          <ContextPopoverBody record={record} close={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
