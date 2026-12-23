// What Fleet View's package is given on Fleet Web (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G1, G4): one store part a machine that serves the store, its `session`, `channel` and `message` records and each
// stream's mark as the copy holds them; the member's channel and message presses; and, for each session, what waits on
// its sheet and on the board, read by the sheet's and the board's own readings (R14), so the package reads neither. Each
// reading is made once a copy's snapshot, which the copy replaces whenever anything of it changed.
import { STORE_KINDS, type StoreIndexKind } from 'org-protocol';
import { readInbox, unreadConversations } from '@shared/fleet/inbox';
import { NOTHING_WAITS, type FleetPart, type FleetPress, type FleetStream, type Waiting } from '@shared/fleet/parts';
import { CHANNEL_KIND, SESSION_KIND } from '@shared/fleet/records';
import { readFleet } from '@shared/fleet/view';
import { MESSAGE_KIND } from '@shared/message-store/records';
import { boardCounts } from '@shared/task-board/counts';
import { isDeferred, type BoardTask } from '@shared/task-board/model';
import { awaited } from '@shared/task-board/presses';
import { summaryOf } from '@shared/sheet/store';
import type { MachineCopy, StoreCopy } from '@shared/store-client/copy';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partCopyOf } from '@shared/store-client/parts';
import { copiedSheets } from '../questions/sheets';

type Copy = Pick<StoreCopy, 'records' | 'presses'>;

const streamsOf = (machine: MachineCopy): FleetStream[] => {
  const entry = machine.kinds.find((k): k is Extract<StoreIndexKind, { form: 'streams' }> => k.kind === MESSAGE_KIND && k.form === 'streams');
  return (entry?.streams ?? []).map((s) => ({ project: s.project, writer: s.writer, session: s.session, to: s.to, mark: s.mark }));
};

/** Everything the fleet's views and the shell's numbers read of one snapshot of the copy. */
export type FleetReading = {
  parts: FleetPart[];
  presses: FleetPress[];
  waiting: ReadonlyMap<string, Waiting>;
  /** The places' numbers (R36): open questions, blocking tasks, unread conversations. */
  counts: { questions: number; tasks: number; messages: number };
  /** The Macs the copy lists that do not sync a kind to Fleet, by kind (G4). */
  unsynced: { task: string[]; question: string[] };
  /** Each channel's name and present member sessions, by machine: what Tasks, Questions and Messages are cut to (G2). */
  channels: ReadonlyMap<string, { name: string; sessions: ReadonlyMap<string, ReadonlySet<string>> }>;
};

const readings = new WeakMap<readonly MachineCopy[], FleetReading>();

export const waitingKey = (machine: string, session: string) => `${machine}\n${session}`;

/** The reading of the copy as `machines` is its snapshot. */
export function fleetReading(copy: Copy, machines: readonly MachineCopy[]): FleetReading {
  const held = readings.get(machines);
  if (held !== undefined) return held;
  const serving = machines.filter((m) => m.store);
  const parts: FleetPart[] = serving.map((m) => ({
    sort: 'store',
    machine: { ref: m.ref, name: m.name },
    copy: { session: partCopyOf(m, SESSION_KIND), channel: partCopyOf(m, CHANNEL_KIND), message: partCopyOf(m, MESSAGE_KIND) },
    sessions: copy.records(m.ref, SESSION_KIND),
    channels: copy.records(m.ref, CHANNEL_KIND),
    messages: copy.records(m.ref, MESSAGE_KIND),
    streams: streamsOf(m),
  }));
  const presses: FleetPress[] = serving.flatMap((m) =>
    (['channel', 'message'] as const).flatMap((kind) => copy.presses(m.ref, kind).map((p) => ({ machine: m.ref, kind, key: p.key, record: p.record, recorded: p.recorded, lines: p.lines, standing: p.standing }))),
  );

  const waiting = new Map<string, Waiting>();
  const add = (machine: string, session: string, more: Partial<Waiting>) => {
    const key = waitingKey(machine, session);
    const was = waiting.get(key) ?? NOTHING_WAITS;
    waiting.set(key, {
      questions: was.questions + (more.questions ?? 0),
      sheet: was.sheet ?? more.sheet ?? null,
      tasks: was.tasks + (more.tasks ?? 0),
      task: was.task ?? more.task ?? null,
      blocking: was.blocking || (more.blocking ?? false),
    });
  };
  let questions = 0;
  let blocking = 0;
  for (const m of serving) {
    // A session's questions are on the sheet it keeps now; the lead names the sheet's storage session (V2)
    for (const sheet of copiedSheets(copy, m.ref).sheets) {
      if (sheet.is !== 'sheet') continue;
      const open = summaryOf(sheet, null).open;
      questions += open;
      if (open > 0) add(m.ref, sheet.keeper, { questions: open, sheet: sheet.session });
    }
    const board = copiedBoard(copy.records(m.ref, STORE_KINDS.task), partCopyOf(m, STORE_KINDS.task)).board;
    if (!board.ok) continue;
    const late = awaited(boardPresses(copy, m.ref), board.board.tasks);
    blocking += boardCounts(board.board.tasks, late).blocking;
    for (const task of openTasks(board.board.tasks, late)) {
      for (const session of new Set(task.askers.map((a) => a.session))) add(m.ref, session, { tasks: 1, task: task.id, blocking: task.class === 'blocking' });
    }
  }
  const channels = new Map<string, { name: string; sessions: Map<string, Set<string>> }>();
  for (const channel of readFleet(parts, Date.now()).channels) {
    const sessions = new Map<string, Set<string>>();
    for (const thread of channel.threads) {
      const held = sessions.get(thread.machine.ref) ?? new Set<string>();
      held.add(thread.session);
      sessions.set(thread.machine.ref, held);
    }
    channels.set(channel.id, { name: channel.name, sessions });
  }
  const unsyncedOf = (kind: string) => serving.filter((m) => m.indexed && !partCopyOf(m, kind).on).map((m) => m.name);
  const reading: FleetReading = {
    parts,
    presses,
    waiting,
    counts: { questions, tasks: blocking, messages: unreadConversations(readInbox(parts)) },
    unsynced: { task: unsyncedOf(STORE_KINDS.task), question: unsyncedOf(STORE_KINDS.question) },
    channels,
  };
  readings.set(machines, reading);
  return reading;
}

/** The board's open tasks as its counts read them: not deferred, not closed by a press still on its way. */
export const openTasks = (tasks: readonly BoardTask[], late: ReadonlySet<string>): BoardTask[] => tasks.filter((t) => t.state === 'open' && !isDeferred(t) && !late.has(t.id));
