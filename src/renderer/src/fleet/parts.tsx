// The small pieces every view of Fleet View draws with (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md):
// a lead as a real link the host moves by, a thread's state mark, the words of what waits, and the readings memoized on
// the parts. ux-wave's look: an ambient state carries no accent (working a filled muted dot, idle and stopped a ring),
// the accent being kept for what needs the owner and for links; a Mac behind keeps each state's shape without its colour.
import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { readInbox, type Conversation } from '@shared/fleet/inbox';
import { readFleet, type FleetSession, type FleetView } from '@shared/fleet/view';
import { useFleet } from './context';
import { FLEET } from './copy';
import type { CameFrom, Lead } from './host';

export const QUIET_LINK = 'rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 focus-visible:outline-2';
export const PLAIN_LINK = 'rounded-sm outline-accent hover:underline focus-visible:outline-2';
export const BUTTON = 'inline-flex h-8 flex-none items-center rounded-md border border-border-strong bg-bg px-3 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-muted pointer-coarse:h-11';
export const TEXT_BUTTON = 'inline-flex min-h-8 flex-none items-center rounded-sm px-1 text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 pointer-coarse:min-h-11';

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function LeadLink({ lead, from, className, children, label }: { lead: Lead; from?: CameFrom; className: string; children: ReactNode; label?: string }) {
  const { host } = useFleet();
  return (
    <a
      href={host.href(lead)}
      aria-label={label}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        host.go(lead, from);
      }}
      className={className}
    >
      {children}
    </a>
  );
}

/** A thread's state as a mark: working a filled dot, every other state a ring; never the accent. */
export function StateMark({ session, behind }: { session: Pick<FleetSession, 'state'>; behind: boolean }) {
  const working = session.state === 'working';
  const colour = behind ? 'border-fg-faint bg-fg-faint' : 'border-fg-muted bg-fg-muted';
  return <span aria-hidden data-fleet-state={session.state} className={`mt-[0.45em] inline-block size-2 flex-none rounded-full border ${working ? colour : `${colour.split(' ')[0]} bg-transparent`}`} />;
}

/** The fleet and the inbox, read once a set of parts. */
export function useReadings(): { fleet: FleetView; inbox: Conversation[] } {
  const { data } = useFleet();
  const { parts, now } = data;
  // The ages a Mac's copy is drawn behind by move with `now` a minute at a time; the rest only with the parts.
  const minute = Math.floor(now / 60_000);
  const fleet = useMemo(() => readFleet(parts, minute * 60_000), [parts, minute]);
  const inbox = useMemo(() => readInbox(parts), [parts]);
  return { fleet, inbox };
}

/** The words of what waits for a set of sessions, each a lead: "2 questions · 3 messages · □ 1 task". */
export function WaitingWords({ questions, messages, tasks, blocking, leads, from }: { questions: number; messages: number; tasks: number; blocking: boolean; leads: { questions: Lead; messages: Lead; tasks: Lead }; from?: CameFrom }) {
  const words: ReactNode[] = [];
  if (questions > 0) words.push(<LeadLink key="q" lead={leads.questions} from={from} className={PLAIN_LINK}>{FLEET.questions(questions)}</LeadLink>);
  if (messages > 0)
    words.push(
      <LeadLink key="m" lead={leads.messages} from={from} className={PLAIN_LINK}>
        <span aria-hidden className="mr-1 inline-block size-1.5 rounded-full bg-accent align-middle" />
        {FLEET.messages(messages)}
      </LeadLink>,
    );
  if (tasks > 0)
    words.push(
      <LeadLink key="t" lead={leads.tasks} from={from} className={PLAIN_LINK}>
        {blocking && (
          <span aria-hidden data-fleet-blocking="" className="mr-1 text-warning">
            □
          </span>
        )}
        {FLEET.tasks(tasks)}
      </LeadLink>,
    );
  if (words.length === 0) return null;
  return (
    <span data-fleet-waiting="" className="inline-flex flex-wrap items-baseline gap-x-1.5 text-fg">
      {words.flatMap((word, at) => (at === 0 ? [word] : [<span key={`d${at}`} aria-hidden className="text-fg-faint">·</span>, word]))}
    </span>
  );
}
