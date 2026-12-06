// A board of several machines (the hosted store's H7, S2 and Z7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, "The board"): each machine's board is a part, with its reads, its host, its presses and what its copy
// says of itself, and the board draws one list from all of them. This machine's own board is a part like another, with
// a door's host and no copy. Declared here and unread until the board draws parts (H7's M2).
import type { PartCopy, StoreMachine, StorePress } from '@shared/store-host/host';
import type { BoardActLine, BoardRead } from '@shared/task-board/model';
import type { BoardView } from '@shared/task-board/view';
import type { StoreBoardHost, TaskBoardHost } from './host';
import type { BoardMemory } from './memory';
import type { TaskBoardProps } from './TaskBoard';

/** One board's props, as every mount of today gives them. M1: an alias of `TaskBoardProps`, here. From M2: the
 *  interface itself, under this name, in `TaskBoard.tsx`, and `TaskBoardProps` is `OneBoardProps | BoardPartsProps`. */
export type OneBoardProps = TaskBoardProps;

/** A task among several machines' (S3): `machine` is a `StoreMachine.ref`. */
export type TaskRef = { machine: string; task: string };
/** A record too large to send (the composite's section 3; `StoreStub`). `blocking`: its envelope carries a notice (S13). */
export type BoardStub = { id: string; title: string; state: string; blocking: boolean };

/** One machine's board among several (S2). The first five members are `OneBoardProps`' own, for this machine. */
export interface BoardPart {
  machine: StoreMachine;
  board: BoardRead | null;
  trouble?: 'unavailable' | 'failed' | null;
  closed: BoardRead | null;
  closedTrouble?: 'unavailable' | 'failed' | null;
  card(task: string): ReturnType<OneBoardProps['card']> | { stub: BoardStub };
  stubs: readonly BoardStub[];
  unread?: number; // records of the part this build cannot read, left out (clause 9); absent: none
  host: TaskBoardHost | StoreBoardHost;
  presses: readonly StorePress<BoardActLine>[]; // none for a door's host
  copy: PartCopy | null; // null: this machine's own board, read from its own services
  pairing?(): number; // as `OneBoardProps.pairing`
}

/** A board of several machines. What is not named here is `OneBoardProps`' own member of the same name. */
export interface BoardPartsProps {
  parts: readonly BoardPart[];
  chosen: TaskRef | null;
  onChoose(task: TaskRef | null): void;
  machine: string | null; // the Mac filter (S8): a ref, or null for every Mac
  onMachine(machine: string | null): void;
  hrefOf?: (task: TaskRef) => string;
  view: BoardView;
  onView(view: BoardView): void;
  memory: BoardMemory;
  onMemory(update: (memory: BoardMemory) => BoardMemory): void;
  onClosedShown?(shown: boolean): void;
  onActed?(task: TaskRef): void;
}
