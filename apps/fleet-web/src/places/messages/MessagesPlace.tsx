// Messages (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G5 to G9): Fleet View's own
// inbox, every Mac's conversations in one list, newest first, cut to a channel's present members by `?channel=`; a
// conversation at its V2 address, beside the list where the screen is wide and alone on a phone.
import { Inbox } from '../../../../../src/renderer/src/fleet';
import type { Route } from '../../addresses';
import { useWide } from '../../shell/wide';

export function MessagesPlace({ route }: { route: Route }) {
  const wide = useWide();
  const open = route.at === 'conversation' ? { machine: route.machine, session: route.session } : null;
  const channel = route.at === 'messages' ? route.channel : null;
  return (
    <div data-fleet-messages="" className={wide ? 'h-full' : open === null ? 'h-full overflow-y-auto' : 'h-full'}>
      <Inbox channel={channel} open={open} wide={wide} />
    </div>
  );
}
