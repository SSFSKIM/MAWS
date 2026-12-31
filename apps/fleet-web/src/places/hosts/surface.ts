// The two store hosts as this page takes them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a): the
// shared adapters (src/shared/store-client/hosts/) with what is this surface's own. A file is the store's route itself,
// under the session's cookie, so a video's ranges are the route's; a link opens in a new tab; the page is a `web-cards`
// device; and diagrams are off, since Fleet's origin draws no agent's text as HTML (S19, V6). A file a task links is read
// whole by the page's own fetch and handed to the board's reader as bytes, which draws it as text or by the page's Markdown
// and saves any other kind as a download; it is never given an address a document could load.
import { STORE_KINDS } from 'org-protocol';
import { pressBy } from '@shared/sheet/store';
import type { StoreClient } from '@shared/store-client/client';
import type { StoreCopy } from '@shared/store-client/copy';
import * as board from '@shared/store-client/hosts/board';
import * as sheet from '@shared/store-client/hosts/sheet';
import { saveBytes } from '../../../../../src/renderer/src/attached-files';
import type { StoreBoardHost } from '../../../../../src/renderer/src/task-board';
import type { StoreSheetHost } from '../../../../../src/renderer/src/sheet';
import { openTab } from '../../frames/host';

const BY = pressBy('web-cards');
const warn = (line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? '');

type Given = { openLink?: (url: string) => void; log?: (line: string, error?: unknown) => void };

export type BoardHostDeps = Omit<board.BoardHostDeps, 'openLink' | 'diagrams' | 'file' | 'bytes' | 'save' | 'fileGeneration' | 'log' | 'copy'> & { copy: board.BoardHostDeps['copy'] & Pick<StoreCopy, 'bytesUrl'>; client: Pick<StoreClient, 'fileBytes'> } & Given;

/** A store's board host for one machine. */
export function storeBoardHost({ client, ...deps }: BoardHostDeps): StoreBoardHost {
  return board.storeBoardHost({
    ...deps,
    fileGeneration: () => 0, // one sign-in: the places, this host among them, are made anew at each
    openLink: deps.openLink ?? openTab,
    diagrams: false,
    file: (record, sha256) => ({ ok: true, url: deps.copy.bytesUrl(deps.machine, STORE_KINDS.task, record, sha256), release: () => {} }),
    bytes: (record, sha256, signal) => client.fileBytes(deps.machine, sha256, { kind: STORE_KINDS.task, record }, undefined, signal),
    save: saveBytes,
    log: deps.log ?? warn,
  });
}

export type SheetHostDeps = Omit<sheet.SheetHostDeps, 'by' | 'openLink' | 'diagrams' | 'log'> & Given;

/** A store's sheet host for one machine. */
export function storeSheetHost(deps: SheetHostDeps): StoreSheetHost {
  return sheet.storeSheetHost({ ...deps, by: BY, openLink: deps.openLink ?? openTab, diagrams: false, log: deps.log ?? warn });
}

/** The sheet's `presses` for one machine. */
export const sheetPresses = (copy: Pick<StoreCopy, 'presses'>, machine: string) => sheet.sheetPresses(copy, machine, BY);
