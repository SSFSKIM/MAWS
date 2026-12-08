// Fleet View's package on Fleet Web (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G1 to
// G3): its host over the store layer, an adapter holding no rule of its own (a press is `pressing`'s, a mark the
// client's, a lead an address of V2 and a move of the router), and the provider every fleet view and the shell's sidebar
// are drawn inside. Opening a session in the foreground is the app's alone: Fleet Web gives none (D11).
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { NOTHING_WAITS } from '@shared/fleet/parts';
import { FleetProvider, type FleetData, type FleetHost, type Lead } from '../../../../../src/renderer/src/fleet';
import { addressOf, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { draftKey } from '../state';
import { fleetReading, waitingKey } from './data';

/** The route a lead names. */
export function routeOf(lead: Lead): Route {
  switch (lead.to) {
    case 'fleet':
      return { at: 'fleet' };
    case 'channel':
      return { at: 'channel', id: lead.id };
    case 'unchanneled':
      return { at: 'unchanneled' };
    case 'find':
      return { at: 'find', channel: lead.channel };
    case 'messages':
      return { at: 'messages', channel: lead.channel };
    case 'conversation':
      return { at: 'conversation', machine: lead.machine, session: lead.session };
    case 'questions':
      return lead.channel === null ? { at: 'questions', machine: null } : { at: 'questions', machine: null, channel: lead.channel };
    case 'tasks':
      return lead.channel === null ? { at: 'tasks', machine: null } : { at: 'tasks', machine: null, channel: lead.channel };
    case 'sheet':
      return { at: 'sheet', machine: lead.machine, id: lead.session, question: null };
    case 'task':
      return { at: 'task', machine: lead.machine, task: lead.task };
  }
}

const log = (line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? '');

/** The clock the package's ages are drawn by: a tick every half minute. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The fleet's data and host from the shell's reads, and the provider around `children`. */
export function FleetMount({ children }: { children: ReactNode }) {
  const { copy, places, go } = useShell();
  const { acts } = places;
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  // A draft written or sent changes what the composer draws
  const drafts = useSyncExternalStore(places.subscribe, places.drafts);
  const now = useNow();
  const reading = fleetReading(copy, machines);
  const data: FleetData = {
    parts: reading.parts,
    presses: reading.presses,
    waiting: (machine, session) => reading.waiting.get(waitingKey(machine, session)) ?? NOTHING_WAITS,
    draft: (machine, session) => drafts.get(draftKey(machine, session)) ?? null,
    now,
  };
  const host: FleetHost = {
    press: (machine, kind, line, record) => acts.press({ machine, kind, record, bound: null, lines: [line], bytes: [] }),
    again: (_machine, key) => acts.again(key),
    cancel: (machine, key) => void acts.cancelPress(machine, key).catch((error: unknown) => log(`cancelling ${key}`, error)),
    mark: (machine, stream, seq) =>
      places.markRead(machine, stream, seq).then(
        () => true,
        (error: unknown) => {
          log(`marking ${stream.writer} read`, error);
          return false;
        },
      ),
    newKey: () => crypto.randomUUID(),
    href: (lead) => addressOf(routeOf(lead)),
    // the entry keeps where it came from and none of its words: a channel's name is the signed-in member's, and the
    // entry outlives a sign-out (the shell reads the words from the copy, `backLabelOf`)
    go: (lead, from) => go(routeOf(lead), from === undefined ? undefined : { address: addressOf(routeOf(from.lead)), label: '' }),
    setDraft: places.setDraft,
    markdown: { diagrams: false }, // V6: no diagram's markup from an agent's text on Fleet's origin (H7's S19)
  };
  return (
    <FleetProvider host={host} data={data}>
      {children}
    </FleetProvider>
  );
}
