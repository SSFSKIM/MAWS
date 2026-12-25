// A board of several machines (the hosted store's H7, S2 and Z7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, "The board"): each machine's board is a part, with its reads, its host, its presses and what its copy
// says of itself, and the board draws one list from all of them. This machine's own board is a part like another, with
// a door's host and no copy. `TaskBoardProps` takes one board (`OneBoardProps`) or these (`BoardPartsProps`).
import type { PartCopy, StoreMachine, StorePress } from '@shared/store-host/host';
import type { BoardActLine, BoardRead } from '@shared/task-board/model';
import type { BoardStub } from '@shared/task-board/presses';
import type { BoardView } from '@shared/task-board/view';
import type { StoreBoardHost, TaskBoardHost } from './host';
import type { BoardMemory } from './memory';
import type { LeftStore, OneBoardProps } from './TaskBoard';

/** A task among several machines' (S3): `machine` is a `StoreMachine.ref`. */
export type TaskRef = { machine: string; task: string };
/** A record too large to send (`@shared/task-board/presses`' own, which a host's reading of a copy names too). */
export type { BoardStub };

/** The machine a part's tasks are keyed under (S3); null: by their ids alone, on a board of one and the surface's own. */
export const keyRef = (part: { machine: StoreMachine | null; home?: true }): string | null => (part.home === true ? null : (part.machine?.ref ?? null));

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
  /** H8: the surface's own board, whose tasks keep the keys a board of one gives them (their ids alone), so a draft, an act
   *  under way and an open card stand while another Mac's part comes or goes. At most one part's. */
  home?: true;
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
  /** As `OneBoardProps.onMemory`: applies `update` at once to the memory as it stands, before it returns, since what the
   *  board sends is decided on what the update found there. A mount keeps its memory in a ref or an external store (a
   *  zustand store, `useSyncExternalStore` over one), never in a `useState` setter, whose updater React may defer to the
   *  next render; the board throws at an act whose update did not run, rather than leave its card locked. */
  onMemory(update: (memory: BoardMemory) => BoardMemory): void;
  onClosedShown?(shown: boolean): void;
  onActed?(task: TaskRef): void;
  left?: LeftStore; // how the list was left, where the surface keeps it
  wideFrom?: number; // its own width at which the card stands beside the list, where the surface has something else beside the board (BOARD_WIDE_PX)
  /** H8, section 5: the hub cannot be used, so nothing of another Mac's part can be sent or grow newer. `list`: the list's
   *  one line, which stands for each part's own of its age; `card`: under the head of another Mac's card; `acts`: beside its
   *  acts, which are disabled meanwhile. */
  hub?: { list: string; card: string; acts: string } | null;
  /** H8, section 4: the surface itself tells of an act a store's part did not apply where its card is not on screen, so the
   *  list's head says none of another Mac's that came second (K15): the notice, or the card, has said it. */
  tellsRefusals?: true;
}
