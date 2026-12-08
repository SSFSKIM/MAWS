// Each machine's part as the components take it (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a;
// the hosted store's H7, Z7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): its name, what its copy
// says of itself for one kind, and its presses, each read from the store layer and holding no rule of its own. What a
// part may offer, how old its copy reads and how a press is drawn are the components'.
import type { PressLine } from 'org-protocol';
import type { PartCopy, StoreMachine, StorePress } from '@shared/store-host/host';
import type { CopiedPress, MachineCopy } from '../store/copy';

/** One machine's part of a kind: the machine, and its copy as Z7's `PartCopy`. */
export type StorePart = { machine: StoreMachine; copy: PartCopy };

/** A part's copy of `kind` from the machine's index; a kind the index does not list is off, with no list. */
export function partCopyOf(machine: MachineCopy, kind: string): PartCopy {
  const entry = machine.kinds.find((k) => k.kind === kind);
  return {
    listed: entry?.listed ?? null,
    heard: machine.heard,
    gone: machine.silent,
    on: entry?.status.on ?? false,
    readOnly: entry?.status.readOnly ?? false,
    set: entry?.status.set ?? null,
    private: entry?.private ?? 0,
  };
}

/** The parts of `kind`: every machine that serves the store, in the copy's order. */
export function partsOf(machines: readonly MachineCopy[], kind: string): StorePart[] {
  return machines.filter((m) => m.store).map((m) => ({ machine: { ref: m.ref, name: m.name }, copy: partCopyOf(m, kind) }));
}

/**
 * A part's `presses` in a unit's own line, from the copy's: `read` takes a press's lines as signed and answers the
 * unit's, or null where they are not the unit's lines (the press is then drawn as one whose lines are not held, S7). A
 * press that names no record is no unit's, and is left out here only. The same copy's list gives the same answer, so a
 * mount sees it move only when the copy did.
 */
export function unitPresses<Line>(read: (lines: readonly PressLine[]) => Line[] | null): (presses: readonly CopiedPress[]) => StorePress<Line>[] {
  const made = new WeakMap<readonly CopiedPress[], StorePress<Line>[]>();
  return (presses) => {
    let unit = made.get(presses);
    if (unit === undefined) {
      unit = presses.flatMap((p) => (p.record === null ? [] : [{ key: p.key, record: p.record, recorded: p.recorded, lines: p.lines === null ? null : read(p.lines), standing: p.standing }]));
      made.set(presses, unit);
    }
    return unit;
  };
}
