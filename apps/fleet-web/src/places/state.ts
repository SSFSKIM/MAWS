// What the places keep beside the copy, for one session (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M7b): each machine's two store hosts, the board's memory and view, each sheet's memory, the Mac the board
// was last filtered to, Messages with the replies being written there, and the page's frames. A memory holds what the
// owner typed and pressed, which is press content, and a view or a filter can name what the store held, so it all lives
// in this tab's memory alone and goes with the copy: when the copy stops (a sign-out, a lost session, another identity)
// everything here is dropped and the frames stop listening.
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import type { StoreSheetHost } from '../../../../src/renderer/src/sheet';
import { EMPTY_MEMORY, type SheetMemory } from '../../../../src/renderer/src/sheet/memory';
import type { StoreBoardHost } from '../../../../src/renderer/src/task-board';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../../../../src/renderer/src/task-board/memory';
import { openTab, pageFrames } from '../frames/host';
import type { StoreClient } from '@shared/store-client/client';
import type { LiveCopy } from '@shared/store-client/copy';
import type { Pressing } from '@shared/store-client/press';
import { createHostedFiles, type HostedFiles } from './messages/files';
import { createHostedMessages, type HostedDeps, type HostedMessages } from './messages/store';
import { storeBoardHost, storeSheetHost } from './hosts/surface';

export type PlacesDeps = {
  copy: HostedDeps['copy'] & Pick<LiveCopy, 'bytesUrl' | 'fate'>;
  acts: Pick<Pressing, 'press' | 'again' | 'cancelPress' | 'upload'>;
  client: Pick<StoreClient, 'fileBytes'>;
  /** The frame host's origin (`SiteInfo.frames`); its frames are made at the first a card asks for. */
  frameOrigin: string;
  /** The page's frames, made once a card first asks for one; `pageFrames` over the window by default. */
  frames?: (frameOrigin: string) => { host: SealedFrameHost; stop(): void };
};

const sheetKey = (machine: string, session: string) => `${machine}\n${session}`;

export class PlacesState {
  #board: BoardMemory = EMPTY_BOARD_MEMORY;
  #view: BoardView = DEFAULT_BOARD_VIEW;
  #filter: string | null = null;
  #sheets = new Map<string, SheetMemory>();
  #boardHosts = new Map<string, StoreBoardHost>();
  #sheetHosts = new Map<string, StoreSheetHost>();
  #frames: { host: SealedFrameHost; stop(): void } | null = null;
  #listeners = new Set<() => void>();

  /** Every Mac's messages; it empties itself when the copy stops. */
  readonly messages: HostedMessages;
  /** The files those messages link; it holds nothing. */
  readonly files: HostedFiles;

  constructor(private readonly deps: PlacesDeps) {
    this.messages = createHostedMessages(deps);
    this.files = createHostedFiles(deps);
    deps.copy.subscribe(() => {
      if (!deps.copy.live()) this.#drop();
    });
  }

  subscribe = (changed: () => void): (() => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };

  // ---- The board ---------------------------------------------------------------------------------------------------

  boardMemory = (): BoardMemory => this.#board;
  rememberBoard = (update: (memory: BoardMemory) => BoardMemory): void => {
    if (!this.deps.copy.live()) return; // a late update after the session's end keeps nothing
    this.#board = update(this.#board);
    this.#changed();
  };
  boardView = (): BoardView => this.#view;
  setBoardView = (view: BoardView): void => {
    this.#view = view;
    this.#changed();
  };
  /** The Mac the board was last filtered to, which a task's address does not carry (S8). */
  taskFilter = (): string | null => this.#filter;
  setTaskFilter = (machine: string | null): void => {
    if (this.#filter === machine) return;
    this.#filter = machine;
    this.#changed();
  };

  // ---- The sheets --------------------------------------------------------------------------------------------------

  sheetMemory = (machine: string, session: string): SheetMemory => this.#sheets.get(sheetKey(machine, session)) ?? EMPTY_MEMORY;
  rememberSheet = (machine: string, session: string, update: (memory: SheetMemory) => SheetMemory): void => {
    if (!this.deps.copy.live()) return;
    const key = sheetKey(machine, session);
    this.#sheets.set(key, update(this.#sheets.get(key) ?? EMPTY_MEMORY));
    this.#changed();
  };

  // ---- The hosts, one of each a machine ----------------------------------------------------------------------------

  boardHost = (machine: string): StoreBoardHost => {
    let host = this.#boardHosts.get(machine);
    if (host === undefined) {
      host = storeBoardHost({ machine, copy: this.deps.copy, acts: this.deps.acts, client: this.deps.client, frames: this.#frameHost });
      this.#boardHosts.set(machine, host);
    }
    return host;
  };

  sheetHost = (machine: string): StoreSheetHost => {
    let host = this.#sheetHosts.get(machine);
    if (host === undefined) {
      host = storeSheetHost({ machine, copy: this.deps.copy, acts: this.deps.acts, client: this.deps.client, frames: this.#frameHost });
      this.#sheetHosts.set(machine, host);
    }
    return host;
  };

  /** B7's frame host over the page's frames, made at the first frame asked for. */
  #frameHost: SealedFrameHost = {
    frame: (document) => {
      this.#frames ??= (this.deps.frames ?? pageFrames)(this.deps.frameOrigin);
      return this.#frames.host.frame(document);
    },
    open: openTab,
  };

  #drop(): void {
    this.#frames?.stop();
    this.#frames = null;
    this.#boardHosts.clear();
    this.#sheetHosts.clear();
    // The view and the filter can name what the store held (a project, a tag, a Mac): they go too
    const held = this.#board !== EMPTY_BOARD_MEMORY || this.#sheets.size > 0 || this.#view !== DEFAULT_BOARD_VIEW || this.#filter !== null;
    this.#board = EMPTY_BOARD_MEMORY;
    this.#sheets.clear();
    this.#view = DEFAULT_BOARD_VIEW;
    this.#filter = null;
    if (held) this.#changed();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
