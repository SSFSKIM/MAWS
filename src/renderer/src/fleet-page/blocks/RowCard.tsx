// What a row leaves out, on its hover (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): its state in
// words, what it works on and what it last told sminos of itself, its Mac, its team and its channels.
import { useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { useWhileShown } from '../../app/shown';
import { useLine, useTitle, useWhen } from '../../projects/session-words';
import { SidebarHoverCard } from '../../sidebar/HoverCard';
import { placesStore, type Listing } from '../../triage/places';
import { useListing } from '../../triage/use-places';
import { useFleetLeft } from '../left';
import { membersOf } from '../roster';
import { useFleet } from '../store';
import { BLOCKS } from './copy';
import { useStateWords } from './state';

/** The row in its hover. A press on the row, which opens its status or takes it away, puts the card away until the pointer comes again; while the status is open it says more than the card, which stays away. */
export function RowHover({ id, title, children }: { id: AppSessionId; title: string; children: (guard: { onPointerDownCapture(): void; onPointerLeave(): void }) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  const told = useFleetLeft((s) => s.status === id);
  return (
    <SidebarHoverCard label={title} open={open && !told} onOpenChange={(next) => setOpen(next && !pressed && !told)} content={<RowCard id={id} title={title} />} closesOnActivate>
      {children({
        onPointerDownCapture: () => {
          setPressed(true);
          setOpen(false);
        },
        onPointerLeave: () => setPressed(false),
      })}
    </SidebarHoverCard>
  );
}

/** How many are in the team it leads and how many of those run, or whose team it is in; null, neither. */
export function useTeamWords(listing: Listing): string | null {
  const { id, lead } = listing;
  const leadTitle = useTitle(lead ?? id);
  const team = useWhileShown(placesStore, ({ of }) => {
    const members = membersOf(of, id);
    return members.length === 0 ? null : BLOCKS.team(members.length, members.filter((member) => of.get(member)?.running === true).length);
  });
  return [lead === null ? null : BLOCKS.teamIn(leadTitle), team].filter((part) => part !== null).join(' · ') || null;
}
/** The names of the channels it is in, as its person may see them. */
export function useChannelNames(id: AppSessionId): readonly string[] {
  const told = useFleet((s) => s.sessions.get(id)?.channels);
  const names = useFleet((s) => s.channels);
  return (told ?? []).flatMap((channel) => names.get(channel) ?? []);
}

function RowCard({ id, title }: { id: AppSessionId; title: string }) {
  const listing = useListing(id);
  return listing === undefined ? null : <Facts listing={listing} title={title} />;
}

function Facts({ listing, title }: { listing: Listing; title: string }) {
  const { id, placed } = listing;
  const state = useStateWords(listing);
  const when = useWhen(listing);
  const mac = useMachineMark(id);
  const team = useTeamWords(listing);
  const channels = useChannelNames(id);
  const words = useFleet((s) => s.sessions.get(id)?.words ?? null);
  const line = useLine(listing);
  // what it asks for or stopped at stands in for its own words, and so does its last line where sminos has none of them
  const waits = placed.why === 'blocked' || placed.why === 'error';
  const says = waits || words === null || (words.charge === '' && words.doing === '') ? line : null;
  const foot = [team, ...channels.map((name) => `# ${name}`)].filter((part) => part !== null).join(' · ');
  return (
    <div className="flex flex-col gap-2 text-ui-sm text-fg">
      <h3 className="m-0 line-clamp-2 min-w-0 text-ui font-semibold break-words">{title}</h3>
      <p className="m-0 text-fg-muted">{[state, when, mac.local ? null : (mac.words ?? BLOCKS.on(mac.name))].filter(Boolean).join(' · ')}</p>
      {says !== null && <p className="m-0 line-clamp-3 break-words">{says}</p>}
      {words !== null && words.charge !== '' && <p className="m-0 line-clamp-3 break-words">{words.charge}</p>}
      {words !== null && (words.doing !== '' || words.next !== '') && (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {words.doing !== '' && <><dt className="text-fg-faint">{BLOCKS.doing}</dt><dd className="m-0 line-clamp-4 break-words">{words.doing}</dd></>}
          {words.next !== '' && <><dt className="text-fg-faint">{BLOCKS.next}</dt><dd className="m-0 line-clamp-3 break-words">{words.next}</dd></>}
        </dl>
      )}
      {foot !== '' && <p className="m-0 text-fg-faint [overflow-wrap:anywhere]">{foot}</p>}
    </div>
  );
}
