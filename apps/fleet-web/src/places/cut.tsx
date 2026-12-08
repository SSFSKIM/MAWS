// Tasks and Questions cut to a channel, and what their lists leave out (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-
// fleet-and-inbox-design.md, G2 and G4). The cut is made here, before the unit's view is handed its parts, so the board's
// and the sheet's components change nothing (R14): a channel's present member sessions on every Mac, under one line that
// names the channel and leads to the whole place. Where the copy lists a Mac that does not sync a kind, the foot of that
// place's list names it, since its items are neither there nor in the icon's count.
import { useSyncExternalStore } from 'react';
import { useReadings } from '../../../../src/renderer/src/fleet';
import { useShell } from '../shell/context';
import { PageLink } from '../shell/link';
import type { Route } from '../addresses';
import { fleetReading } from './fleet/data';

const QUIET_LINK = 'rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 focus-visible:outline-2';

/** A channel's present member sessions, by machine; null where no channel is named, empty for one the copy lacks. */
export function useChannelCut(channel: string | null | undefined): { name: string; sessions: ReadonlyMap<string, ReadonlySet<string>> } | null {
  const { fleet } = useReadings();
  if (channel === null || channel === undefined) return null;
  const found = fleet.channels.find((c) => c.id === channel);
  const sessions = new Map<string, Set<string>>();
  for (const thread of found?.threads ?? []) {
    const held = sessions.get(thread.machine.ref) ?? new Set<string>();
    held.add(thread.session);
    sessions.set(thread.machine.ref, held);
  }
  return { name: found?.name ?? channel, sessions };
}

/** The one line over a cut place: whose it is, and the way to the whole place. */
export function CutLine({ what, name, all }: { what: string; name: string; all: Route }) {
  return (
    <p data-fleet-cut={name} className="m-0 flex-none border-b border-border px-4 py-2 text-fg-muted">
      {`${what} of ${name}’s threads · `}
      <PageLink to={all} className={QUIET_LINK}>
        {`All ${what.toLowerCase()}`}
      </PageLink>
    </p>
  );
}

/** The foot of a place's list: each Mac the copy lists that does not sync `kind` to Fleet. */
export function Unsynced({ kind }: { kind: 'task' | 'question' }) {
  const { copy } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const names = fleetReading(copy, machines).unsynced[kind];
  const noun = kind === 'task' ? 'tasks' : 'questions';
  return names.map((name) => (
    <p key={name} data-fleet-unsynced={kind} className="m-0 flex-none px-4 py-2 text-ui-sm text-fg-muted">
      {`${name} does not sync its ${noun} to Fleet, so they are not here or in the icon’s count.`}
    </p>
  ));
}
