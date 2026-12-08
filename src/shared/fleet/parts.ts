// What Fleet View's package is given, one part per machine (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G1; the composite's V5): a machine's `session`, `channel` and `message` records, each stream's read mark, and how the
// part's acts are made. Pure types, read by the package's readings (./view.ts, ./inbox.ts) and its components
// (src/renderer/src/fleet/); a host makes them from what it reads, and the package fetches and keeps nothing.
//
// A **store part** is a machine as the hub's copy holds it: each kind's `PartCopy` (H7's, so `copyBehind` is the one rule
// for a Mac behind), and acts that are presses. A **local part** is the app's own machine (FV6), read live: no copy,
// never behind, and acts that go straight to its door and come back as the door's answer.
import type { StoreRead } from 'org-protocol';
import type { PartCopy, PressStanding, StoreMachine } from '@shared/store-host/host';

/** One message stream of the part as the index gives it: its last number and how far the member has read it. */
export type FleetStream = { project: string; writer: string; session: string | null; to: number; mark: number | null };

type PartBase = {
  machine: StoreMachine;
  sessions: readonly StoreRead[];
  channels: readonly StoreRead[];
  /** Every message record the member may read, a kept reply's among them, in rising number within each stream. */
  messages: readonly StoreRead[];
  streams: readonly FleetStream[];
};

/** A part's three kinds as its copy says them. */
export type FleetCopies = { session: PartCopy; channel: PartCopy; message: PartCopy };

/** What a machine's door answered a local act: the verdict it printed, or why it was not run. */
export type LocalAnswer = { verdict: Record<string, unknown> } | { refused: string };

export type FleetStorePart = PartBase & { sort: 'store'; copy: FleetCopies };
export type FleetLocalPart = PartBase & {
  sort: 'local';
  /** The door's set for a channel act on this machine, as `sminos channel act --set` says it; null: not known. */
  channelSet: number | null;
  /** One line to the machine's own door, answered by the door. */
  door(kind: 'channel' | 'message', line: Record<string, unknown>): Promise<LocalAnswer>;
};
export type FleetPart = FleetStorePart | FleetLocalPart;

/**
 * One of the member's `channel` or `message` presses, keyed by machine and key. Unlike H7's `StorePress` its record may
 * be null: a channel act names none, and a reply names the message it was written under or none (G1). `lines` are as
 * signed, read back by the package's own guards; null where the host holds none.
 */
export type FleetPress = {
  machine: string;
  kind: 'channel' | 'message';
  key: string;
  record: string | null;
  recorded: string | null;
  lines: readonly unknown[] | null;
  standing: PressStanding;
};

/** What waits elsewhere for one session, from the sheet's and the board's own readings (R14): its open questions and the
 * sheet they are on (its storage session, V2), and its open tasks, the first of them, and whether one blocks. */
export type Waiting = { questions: number; sheet: string | null; tasks: number; task: string | null; blocking: boolean };

export const NOTHING_WAITS: Waiting = { questions: 0, sheet: null, tasks: 0, task: null, blocking: false };

/** Whether a part's copy of `kind` is drawn as behind: a local part never is. */
export const partCopy = (part: FleetPart, kind: keyof FleetCopies): PartCopy | null => (part.sort === 'store' ? part.copy[kind] : null);
