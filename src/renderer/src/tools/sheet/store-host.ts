// The sheet's host for another Mac's record drawn from its copy at the hub (the hosted store's H8, docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 6): the shared adapter over the window's copy (@shared/store-client/hosts/
// sheet), with what is the app's own. A press goes to main, which signs and sends it; a reference's bytes are read through
// main in pages; a pasted picture is scaled as the composer's are and sent up before the press that names it; an option's
// preview is framed at a sealed token of main's, as this Mac's are (./host.ts). One host a Mac for the window.
import type { MachineRef } from '@shared/machine/ref';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SheetImageType, SheetLine } from '@shared/sheet/model';
import { pressable, type SheetShown } from '@shared/sheet/store-host';
import { StoreRefused } from '@shared/store-client/client';
import { storeSheetHost } from '@shared/store-client/hosts/sheet';
import { downscaleImage } from '../../composer/editor/attachments';
import { ipc } from '../../ipc/client';
import { putOfPressed, SHEET_WORDS, type SheetSendResult, type StoreSheetHost } from '../../sheet';
import { otherMacs } from '../../task-board-app/other-macs';
import { registeredActions } from '../../transcript/view/registry';
import { bytesOf, sealedFrame } from './host';

/** A file of a record, whole, through main; throws what the store's client would. */
async function fileBytes(client: MawsBridge, machine: string, sha256: string, { kind, record }: { kind: string; record: string }): Promise<Uint8Array> {
  const pages: Uint8Array[] = [];
  let size: number | null = null;
  let offset = 0;
  while (size === null || offset < size) {
    const result = await client.invoke('org.store.file', { machine, kind, record, sha256, offset });
    if (!result.ok) throw new Error(result.error.message);
    const page = result.value;
    if (!page.ok) throw page.why === 'gone' ? new StoreRefused(404, 'not-found') : new Error('the file could not be read');
    if ((size !== null && page.bytes !== size) || page.content.length === 0) throw new Error('a page that is not the file’s next');
    size = page.bytes;
    pages.push(page.content);
    offset += page.content.length;
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const page of pages) {
    whole.set(page.subarray(0, size - at), at);
    at += page.length;
  }
  return whole;
}

export function createOtherMacSheetHost(machine: string, client: MawsBridge = ipc): StoreSheetHost {
  const host = storeSheetHost({
    machine,
    copy: otherMacs,
    acts: { press: (act) => otherMacs.press(act), again: otherMacs.again, cancelPress: otherMacs.cancel, upload: (ref, bytes) => otherMacs.upload(ref, bytes) },
    client: { fileBytes: (ref, sha256, at) => fileBytes(client, ref, sha256, at) },
    frames: { frame: (document) => sealedFrame(client, document) },
    by: 'maws',
    openLink: (url, options) => registeredActions().openExternal(url, null, options),
    diagrams: true,
    log: (line, error) => console.warn(`[sheet] ${line}`, error),
  });
  return {
    ...host,
    async saveImage(session, image) {
      try {
        const scaled = await downscaleImage(new Blob([image.bytes as BlobPart], { type: image.mediaType }), image.mediaType);
        return await host.saveImage!(session, { mediaType: scaled.mediaType as SheetImageType, bytes: bytesOf(scaled.data) });
      } catch (error) {
        return { ok: false, why: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

const hosts = new Map<string, StoreSheetHost>();
export function otherMacSheetHost(machine: MachineRef): StoreSheetHost {
  let host = hosts.get(machine);
  if (host === undefined) hosts.set(machine, (host = createOtherMacSheetHost(machine)));
  return host;
}

/** A picture pasted while the Mac was offline is at the hub, under this name, and not on that Mac (`pressUploadName`). */
const AT_HUB = /^uploads\/store-[0-9a-f]{64}\./;
/** A name from the hub needs its road unless this window still has the bytes or X already lists the picture. */
export const needsHub = (lines: readonly SheetLine[], held?: ReadonlyMap<string, unknown>, queued?: ReadonlySet<string>): boolean =>
  lines.some((line) => (line.images ?? []).some((path) => AT_HUB.test(path) && !held?.has(path) && !queued?.has(path)));

/** Such a Send, made through the store where the copy holds what it answers. Its lines are held for Send again otherwise:
 * the hub may be out of reach, or the copy a moment behind. */
export async function sendThroughHub(host: StoreSheetHost, session: string, lines: SheetLine[], shown: SheetShown | null, mac: string): Promise<SheetSendResult> {
  if (shown === null || !pressable(lines, shown)) return { ok: false, why: 'failed', message: SHEET_WORDS.store.pictureWaits(mac) };
  const pressed = await host.press(session, lines, shown);
  const put = putOfPressed(lines, pressed);
  return put.ok ? { ...put, ...(pressed.sent !== 'no' && { press: pressed.press }) } : { ...put, why: 'failed' };
}
