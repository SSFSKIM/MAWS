// The line over a tab (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 1): where there is no room for a
// session's cards beside the tab in view, one line under the tabs says how the session stands: what it does and for how
// long, what waits on the person, and how many agents and commands run or failed. Pressing it opens the same cards over
// the tab, in a popover of its own: Escape or a press outside closes it and gives the keyboard back, and an Escape it
// takes goes no further. Opening a tab from it closes it, so what was opened is not covered. It stands for the cards of
// the session in view, whose holds are its own while it is on screen (`cardsPlace`, app/shell-geometry.ts, decides).
import { Popover } from 'radix-ui';
import { useEffect } from 'react';
import { dateFormats } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import { useShellView } from '../app/shell-view';
import { readable, ShownProvider, useHoldsWhileShown, useWhileShown } from '../app/shown';
import { selectWaitingRequests, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useTranscriptStore } from '../stores/transcript';
import { formatAgo } from '../tools/agents/model/elapsed';
import { SLOW_TICK_MS, useTicker } from '../tools/agents/subagents/shared';
import { useTaskGraph } from '../tools/agents/store';
import { holdCover } from '../tools/browser/covering';
import { blockedCallsOf } from '../transcript/model/blocked-list';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { CARDS_COPY } from './copy';
import { useAgents } from './summary/Agents';
import { useBackground } from './summary/BackgroundWork';
import { ranFor, standMark } from './summary/Now';
import { Chevron, RunMark } from './summary/parts';
import { useSessionTranscript } from './summary/session-transcript';
import { FloatingSummary } from './summary/Summary';
import { useSessionStand } from './summary/use-stand';
import { surfaceTabs } from './surface-model';

const COPY = CARDS_COPY.line;
const attention = readable(useAttention);
const transcripts = readable(useTranscriptStore);

const setOver = (session: AppSessionId | null) => useShellView.setState({ cardsOver: session });

export function CardsLine({ session }: { session: AppSessionId }) {
  const open = useShellView((s) => s.cardsOver === session);
  const front = useLayout((s) => surfaceTabs(s, s.shown).map((tab) => tab.id).join('\n'));
  useEffect(() => () => void useShellView.setState((s) => (s.cardsOver === session ? { cardsOver: null } : s)), [session, front]); // another tab in front, another session, or no line: closed
  useEffect(() => (open ? holdCover() : undefined), [open]); // an in-app browser's own view yields to it
  return (
    <Popover.Root open={open} onOpenChange={(next) => setOver(next ? session : null)} modal={false}>
      <Line session={session} open={open} />
      <Popover.Portal>
        <Popover.Content
          data-cards-over=""
          aria-label={COPY.dialog}
          side="bottom"
          align="end"
          sideOffset={4}
          alignOffset={8}
          collisionPadding={8}
          onInteractOutside={(event) => (event.target as Element | null)?.closest?.('[data-cards-icon]') && event.preventDefault()} // the icon closes it itself; else its press would open it again
          className="z-50 flex max-h-[min(var(--radix-popover-content-available-height),820px)] w-[304px] flex-col overflow-hidden rounded-lg border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float"
        >
          <ShownProvider shown={open}>
            <FloatingSummary appSessionId={session} />
          </ShownProvider>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Line({ session, open }: { session: AppSessionId; open: boolean }) {
  useSessionTranscript(session);
  useHoldsWhileShown([session], (key) => useTaskGraph.getState().watch(key as AppSessionId));
  const { stand, turn } = useSessionStand(session);
  const requests = useWhileShown(attention, (s) => selectWaitingRequests(s, session).length);
  const blocked = useWhileShown(transcripts, (s) => blockedCallsOf(s.entries[session]).unapproved.length);
  const agents = useAgents(session)?.counts ?? null;
  const background = useBackground(session);
  const timed = (stand.since !== null && (stand.kind === 'working' || stand.kind === 'waiting')) || stand.ended !== null;
  const now = useTicker(timed, SLOW_TICK_MS);
  const time = stand.ended !== null ? formatAgo(Math.max(0, now - Date.parse(stand.ended.at))) : timed ? dateFormats().age(ranFor(session, stand, now)) : null;
  const waits = requests + blocked;
  const going = (agents?.running ?? 0) + (agents?.waiting ?? 0);
  const failed = (stand.kind === 'working' ? 0 : (turn?.failures.length ?? 0)) + (agents?.failed ?? 0) + background.failed;
  const mark = standMark(stand.kind);
  const name = [stand.headline, time, waits > 0 && COPY.wait(waits), going > 0 && `${COPY.agents(going)} running`, background.running > 0 && `${COPY.running(background.running)} in the background`, failed > 0 && COPY.failed(failed)].filter(Boolean).join(', ');
  return (
    <Popover.Trigger
      data-cards-line=""
      data-stand={stand.kind}
      aria-label={`${COPY.open}. ${name}`}
      title={stand.headline}
      className="@container flex h-[34px] w-full shrink-0 items-center gap-2 border-b border-border px-3.5 text-left text-ui-sm text-fg-muted tabular-nums outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 data-[state=open]:bg-bg-active data-[state=open]:text-fg"
    >
      {mark !== null && <RunMark state={mark} named={false} />}
      <span data-part="headline" className="min-w-0 truncate">{stand.headline}</span>
      {time !== null && <span data-part="time" className="hidden shrink-0 @[300px]:inline">{time}</span>}
      <span className="flex-1" />
      {waits > 0 && (
        <span data-part="waits" className="flex shrink-0 items-center gap-1 text-warning">
          <AttentionSymbol char="◐" className="size-3" />
          {waits}
        </span>
      )}
      {going > 0 && <span data-part="agents" className="shrink-0">{COPY.agents(going)}</span>}
      {background.running > 0 && <span data-part="running" className="hidden shrink-0 @[360px]:inline">{COPY.running(background.running)}</span>}
      {failed > 0 && <span data-part="failed" className="shrink-0 text-danger">{COPY.failed(failed)}</span>}
      <Chevron open={open} className="size-3" />
    </Popover.Trigger>
  );
}
