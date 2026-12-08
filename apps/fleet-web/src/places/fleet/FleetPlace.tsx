// The fleet (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2; R19, R35): on a phone `/` is
// the channel list and a channel its own page; wide, the channels are the sidebar's and `/` opens the first channel.
// Unchanneled is a page of its own on both; the picker is a page narrow and, wide, a dialog over the channel it adds to
// (or the fleet's root), its address the same. The page restores no last place.
import { useEffect, useRef } from 'react';
import { ChannelList, ChannelPage, Picker, UnchanneledPage, useReadings } from '../../../../../src/renderer/src/fleet';
import type { Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { useWide } from '../../shell/wide';

function FleetRoot() {
  const wide = useWide();
  const { fleet } = useReadings();
  if (!wide) return <ChannelList />;
  const first = fleet.channels[0];
  return first === undefined ? <UnchanneledPage /> : <ChannelPage id={first.id} />;
}

/** The picker over the view it was opened from; Escape, the close button or a press outside it goes back there. */
function PickerDialog({ channel }: { channel: string | null }) {
  const { go } = useShell();
  const box = useRef<HTMLDivElement>(null);
  const close = () => go(channel === null ? { at: 'fleet' } : { at: 'channel', id: channel });
  const closing = useRef(close);
  useEffect(() => {
    closing.current = close;
  });
  useEffect(() => {
    const was = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closing.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      was?.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 pt-[10vh]" onClick={(event) => event.target === event.currentTarget && close()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={channel === null ? 'Find a session' : 'Add a thread'} className="max-h-[75vh] w-full max-w-[640px] overflow-y-auto rounded-xl border border-border bg-bg shadow-lg">
        <div className="flex justify-end px-2 pt-2">
          <button type="button" onClick={close} className="rounded-md px-2 py-1 text-fg-muted outline-accent hover:bg-bg-hover focus-visible:outline-2">
            Close
          </button>
        </div>
        <Picker channel={channel} />
      </div>
    </div>
  );
}

export function FleetPlace({ route }: { route: Route }) {
  const wide = useWide();
  const under = route.at === 'channel' ? <ChannelPage id={route.id} /> : route.at === 'unchanneled' ? <UnchanneledPage /> : route.at === 'find' && wide && route.channel !== null ? <ChannelPage id={route.channel} /> : <FleetRoot />;
  return (
    <div data-fleet-place="" className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[960px]">{route.at === 'find' && !wide ? <Picker channel={route.channel} /> : under}</div>
      {route.at === 'find' && wide && <PickerDialog channel={route.channel} />}
    </div>
  );
}
