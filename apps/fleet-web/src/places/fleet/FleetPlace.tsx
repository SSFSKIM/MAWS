// The fleet (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2; R19, R35): on a phone `/` is
// the channel list and a channel its own page; wide, the channels are the sidebar's and `/` opens the first channel.
// Unchanneled is a page of its own on both; the picker is a page narrow and, wide, a dialog over the channel it adds to
// (or the fleet's root), its address the same. The page restores no last place.
import { useEffect, useRef } from 'react';
import { ChannelList, ChannelPage, Picker, UnchanneledPage, useReadings } from '../../../../../src/renderer/src/fleet';
import { parseRoute, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { useWide } from '../../shell/wide';

function FleetRoot() {
  const wide = useWide();
  const { fleet } = useReadings();
  if (!wide) return <ChannelList />;
  const first = fleet.channels[0];
  return first === undefined ? <UnchanneledPage /> : <ChannelPage id={first.id} />;
}

/** The picker over the view it was opened from, a modal dialog (the platform's own: what is under it is inert). Escape,
 * Close or a press outside it goes back to that view: the entry before, where a lead opened it, else its channel. */
function PickerDialog({ channel, origin }: { channel: string | null; origin: boolean }) {
  const { go } = useShell();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => (origin ? history.back() : go(channel === null ? { at: 'fleet' } : { at: 'channel', id: channel }));
  useEffect(() => {
    const shown = dialog.current;
    if (shown !== null && !shown.open && typeof shown.showModal === 'function') shown.showModal();
    return () => shown?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={channel === null ? 'Find a session' : 'Add a thread'}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => event.target === event.currentTarget && close()}
      className="m-auto mt-[10vh] max-h-[75vh] w-full max-w-[640px] overflow-y-auto rounded-xl border border-border bg-bg p-0 text-fg shadow-lg backdrop:bg-black/30"
    >
      <div className="flex justify-end px-2 pt-2">
        <button type="button" onClick={close} className="rounded-md px-2 py-1 text-fg-muted outline-accent hover:bg-bg-hover focus-visible:outline-2">
          Close
        </button>
      </div>
      <Picker channel={channel} />
    </dialog>
  );
}

/** The view a wide picker opens over: the place its lead came from, else its channel, else the fleet's root. */
function Under({ origin, channel }: { origin: string | null; channel: string | null }) {
  const at = origin === null ? -1 : origin.indexOf('?');
  const from = origin === null ? null : at === -1 ? parseRoute(origin, '') : parseRoute(origin.slice(0, at), origin.slice(at));
  if (from?.at === 'unchanneled') return <UnchanneledPage />;
  const id = from?.at === 'channel' ? from.id : channel;
  return id === null ? <FleetRoot /> : <ChannelPage id={id} />;
}

export function FleetPlace({ route }: { route: Route }) {
  const wide = useWide();
  const { cameFrom } = useShell();
  const origin = route.at === 'find' ? (cameFrom?.() ?? null) : null;
  return (
    <div data-fleet-place="" className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[960px]">
        {route.at === 'channel' ? (
          <ChannelPage id={route.id} />
        ) : route.at === 'unchanneled' ? (
          <UnchanneledPage />
        ) : route.at === 'find' ? (
          wide ? (
            <Under origin={origin?.address ?? null} channel={route.channel} />
          ) : (
            <Picker channel={route.channel} />
          )
        ) : (
          <FleetRoot />
        )}
      </div>
      {route.at === 'find' && wide && <PickerDialog channel={route.channel} origin={origin !== null} />}
    </div>
  );
}
