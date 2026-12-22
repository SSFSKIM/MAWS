// A session on a project's card: its mark, its title and what it wants or does. A line, not a control: the card opens.
import type { Listing } from '../triage/places';
import { PlaceMark } from '../triage/PlaceMark';
import { useLine, useTitle } from './session-words';

export function SessionLine({ listing }: { listing: Listing }) {
  const title = useTitle(listing.id);
  const line = useLine(listing);
  return (
    <li className="flex h-6 min-w-0 items-center gap-[7px]">
      <PlaceMark listing={listing} />
      <span className={`truncate ${line === null ? 'min-w-0' : 'max-w-[52%] shrink-0'}`}>{title}</span>
      {line !== null && <span className="min-w-0 truncate text-fg-muted">{line}</span>}
    </li>
  );
}
