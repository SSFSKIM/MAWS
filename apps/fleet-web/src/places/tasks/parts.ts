// Tasks' parts (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; the hosted store's H7, Z7, "The
// board"): one `BoardPart` a machine that serves the store, its reads, stubs and cards H7's `boardOfCopy` over the
// copy's task records under the kind's status, so a task's body is read under its `status.set`. Each call makes a new
// list of new parts: the components read a part by identity (H7's "a part is handed again when it changes"), and the
// copy hands its records and presses anew whenever anything of it changed.
import { STORE_KINDS } from 'org-protocol';
import type { BoardPart, StoreBoardHost } from '../../../../../src/renderer/src/task-board';
import type { MachineCopy, StoreCopy } from '@shared/store-client/copy';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partsOf } from '@shared/store-client/parts';

const TASK = STORE_KINDS.task;

export function boardParts(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[], hostOf: (machine: string) => StoreBoardHost): BoardPart[] {
  return partsOf(machines, TASK).map(({ machine, copy: part }) => {
    const read = copiedBoard(copy.records(machine.ref, TASK), part);
    return {
      machine,
      board: read.board,
      closed: read.closed,
      card: read.card,
      stubs: read.stubs,
      unread: read.unread,
      host: hostOf(machine.ref),
      presses: boardPresses(copy, machine.ref),
      copy: part,
    };
  });
}
