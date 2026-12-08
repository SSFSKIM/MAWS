// The fleet (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2; R19, R35): on a phone `/` is
// the channel list and a channel its own page; wide, the channels are the sidebar's and `/` opens the first channel.
// Unchanneled and the picker are pages of their own on both. The page restores no last place.
import { ChannelList, ChannelPage, Picker, UnchanneledPage, useReadings } from '../../../../../src/renderer/src/fleet';
import type { Route } from '../../addresses';
import { useWide } from '../../shell/wide';

function FleetRoot() {
  const wide = useWide();
  const { fleet } = useReadings();
  if (!wide) return <ChannelList />;
  const first = fleet.channels[0];
  return first === undefined ? <UnchanneledPage /> : <ChannelPage id={first.id} />;
}

export function FleetPlace({ route }: { route: Route }) {
  return (
    <div data-fleet-place="" className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[960px]">
        {route.at === 'channel' ? <ChannelPage id={route.id} /> : route.at === 'unchanneled' ? <UnchanneledPage /> : route.at === 'find' ? <Picker channel={route.channel} /> : <FleetRoot />}
      </div>
    </div>
  );
}
