// The two store hosts as this page takes them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a): the
// shared adapters (src/shared/store-client/hosts/) with what is this surface's own. A file is the store's route itself,
// under the session's cookie, so a video's ranges are the route's; a link opens in a new tab; the page is a `web-cards`
// device; diagrams are off, since Fleet's origin draws no agent's text as HTML (S19, V6); a sheet's previous questions
// are read from the hub; and a pasted picture is scaled down before it is sent, as the app's is.
import { STORE_KINDS } from 'org-protocol';
import { pressBy } from '@shared/sheet/store';
import type { StoreCopy } from '@shared/store-client/copy';
import * as board from '@shared/store-client/hosts/board';
import * as sheet from '@shared/store-client/hosts/sheet';
import type { StoreBoardHost } from '../../../../../src/renderer/src/task-board';
import { SHEET_WORDS, type StoreSheetHost } from '../../../../../src/renderer/src/sheet';
import { downscaleImage } from '../../../../../src/renderer/src/composer/editor/attachments';
import type { SheetImageType } from '@shared/sheet/model';
import { openTab } from '../../frames/host';

const BY = pressBy('web-cards');
const warn = (line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? '');

type Given = { openLink?: (url: string) => void; log?: (line: string, error?: unknown) => void };

export type BoardHostDeps = Omit<board.BoardHostDeps, 'openLink' | 'diagrams' | 'file' | 'log' | 'copy'> & { copy: board.BoardHostDeps['copy'] & Pick<StoreCopy, 'bytesUrl'> } & Given;

/** A store's board host for one machine. */
export function storeBoardHost(deps: BoardHostDeps): StoreBoardHost {
  return board.storeBoardHost({
    ...deps,
    openLink: deps.openLink ?? openTab,
    diagrams: false,
    file: (record, sha256) => ({ ok: true, url: deps.copy.bytesUrl(deps.machine, STORE_KINDS.task, record, sha256), release: () => {} }),
    log: deps.log ?? warn,
  });
}

export type SheetHostDeps = Omit<sheet.SheetHostDeps, 'by' | 'openLink' | 'diagrams' | 'file' | 'log' | 'copy'> & {
  copy: sheet.SheetHostDeps['copy'] & sheet.HistoryDeps['copy'] & Pick<StoreCopy, 'bytesUrl'>;
  /** Scales a picture down to what a model reads; the browser's own by default. */
  scale?: typeof downscaleImage;
} & Given;

/** A store's sheet host for one machine. */
export function storeSheetHost(deps: SheetHostDeps): StoreSheetHost {
  const { machine, copy, client, scale = downscaleImage } = deps;
  const file: sheet.HistoryDeps['file'] = (kind, record, sha256) => ({ ok: true, url: copy.bytesUrl(machine, kind, record, sha256), release: () => {} });
  const host = sheet.storeSheetHost({ ...deps, by: BY, openLink: deps.openLink ?? openTab, diagrams: false, file, log: deps.log ?? warn });
  const history = sheet.closedHistory({ machine, copy, client, file });
  return {
    ...host,
    history,
    body: (session, of) => ('upload' in of ? history.upload(session, of.upload) : host.body(session, of)),
    async saveImage(session, image) {
      let scaled: Awaited<ReturnType<typeof downscaleImage>>;
      try {
        scaled = await scale(new Blob([image.bytes.slice()], { type: image.mediaType }), image.mediaType);
      } catch {
        return { ok: false, why: SHEET_WORDS.pasteFailed };
      }
      return host.saveImage!(session, { mediaType: scaled.mediaType as SheetImageType, bytes: Uint8Array.from(atob(scaled.data), (c) => c.charCodeAt(0)) });
    },
  };
}

/** The sheet's `presses` for one machine. */
export const sheetPresses = (copy: Pick<StoreCopy, 'presses'>, machine: string) => sheet.sheetPresses(copy, machine, BY);
