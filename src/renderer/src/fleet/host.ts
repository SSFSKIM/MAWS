// What Fleet View's package asks of a host (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G1; the composite's V5). The package fetches nothing, keeps nothing, knows no router and imports nothing under
// `apps/`: Fleet Web mounts it from the hub's copy, the MAWS app (FV6) from its own reads. A host gives the parts, the
// member's presses, what waits on each session, and the members below; every lead is an address the host writes and a
// move the host makes.
import type { Pressed } from '@shared/store-host/host';
import type { FleetPart, FleetPress, Waiting } from '@shared/fleet/parts';

export type { FleetPart, FleetPress, Waiting } from '@shared/fleet/parts';

/** Where a row or a word leads. A channel's leads cut a place to that channel's present members on every Mac. */
export type Lead =
  | { to: 'fleet' }
  | { to: 'channel'; id: string }
  | { to: 'unchanneled' }
  | { to: 'find'; channel: string | null }
  | { to: 'messages'; channel: string | null }
  | { to: 'conversation'; machine: string; session: string }
  | { to: 'questions'; channel: string | null }
  | { to: 'tasks'; channel: string | null }
  | { to: 'sheet'; machine: string; session: string }
  | { to: 'task'; machine: string; task: string };

/** Where a lead was followed from, for the way back from what it opens (G3): a channel's or a thread's place, by name. */
export type CameFrom = { lead: Lead; label: string };

/** What the package keeps nothing of: the reply being written in each conversation, bound when composing began (G8). */
export type Draft = { machine: string; session: string; anchor: string | null; text: string };

export interface FleetHost {
  /** One of the owner's acts as a press of `kind` (a store part's), its one line as written, `record` what it names. */
  press(machine: string, kind: 'channel' | 'message', line: Record<string, unknown> & { key: string }, record: string | null): Promise<Pressed>;
  /** A press of unknown arrival sent again: the same bytes under the same key (D11). */
  again(machine: string, key: string): void;
  /** A waiting press taken back; one already handed stays as it stands. */
  cancel(machine: string, key: string): void;
  /** The member's read mark of one message stream moved to `seq`; never lowered. Settles true once the hub took it,
   *  false where it did not (the host has said why), so the view writes it again. */
  mark(machine: string, stream: { project: string; writer: string }, seq: number): Promise<boolean>;
  /** A fresh key for one press, a lower-case UUID. */
  newKey(): string;
  href(lead: Lead): string;
  /** Moves to `lead`; `from` is where its way back goes. */
  go(lead: Lead, from?: CameFrom): void;
  /** Keeps the reply being written in a conversation (`FleetData.draft` gives it back); null: none. */
  setDraft(machine: string, session: string, draft: Draft | null): void;
  /** Opens a session in the foreground: the MAWS app's alone (D1); Fleet Web gives none. */
  openForeground?(machine: string, session: string): void;
  /** Whether a closed `mermaid` fence is drawn as a diagram (H7's S19): Fleet Web's origin says no (V6). */
  readonly markdown?: { diagrams: boolean };
}

/** What every view of the package reads beside the host. `now` moves the ages a view draws; the host ticks it. */
export type FleetData = {
  parts: readonly FleetPart[];
  presses: readonly FleetPress[];
  waiting(machine: string, session: string): Waiting;
  /** The reply being written in a conversation, as the host keeps it for the session; null where none. */
  draft(machine: string, session: string): Draft | null;
  now: number;
};

export type { Pressed };
