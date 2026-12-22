// The board's host for one other Mac's tasks (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-h8-
// app.md, sections 1, 3 and 4): the shared adapter over the window's copy (@shared/store-client/hosts/board), with what
// is the app's own. A press goes to main, which signs and sends it. A file's bytes are read through main in pages and
// drawn from an object URL, as this Mac's are (./host.ts); diagrams, sealed frames and links are as on its own cards.
// Defer and Move to Open are not offered, since a line of either cannot yet name the deferral its card showed (T7).
//
// One host a Mac for the window, so a file's read, a frame and a link keep their functions while the copy moves.
import { ATTACHED_PAGE_BYTES, boundOf, type AttachedKind } from '@shared/attached-files/kinds';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { storeBoardHost } from '@shared/store-client/hosts/board';
import type { StoreBoardHost } from '../task-board';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { latestSession, openTaskPath, windowTaskBoardHost } from './host';
import { TASKS } from './copy';
import { otherMacs, TASK, type OtherMac } from './other-macs';

/** The bytes a record names, read whole through main; a read its signal ends asks for no further page. */
async function readOtherFile(client: MawsBridge, machine: string, record: string, sha256: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  const pages: Uint8Array<ArrayBuffer>[] = [];
  let size: number | null = null;
  let offset = 0;
  while (size === null || offset < size) {
    if (signal.aborted) return { ok: false, why: 'failed' };
    const result = await client.invoke('org.store.file', { machine, kind: TASK, record, sha256, offset }).catch(() => null);
    if (result === null || !result.ok) return { ok: false, why: 'failed' };
    const page = result.value;
    if (!page.ok) return { ok: false, why: page.why };
    if (page.type !== kind || page.bytes > boundOf(kind)) return { ok: false, why: 'gone' };
    if ((size !== null && page.bytes !== size) || page.content.length === 0 || page.content.length > ATTACHED_PAGE_BYTES) return { ok: false, why: 'failed' };
    size = page.bytes;
    pages.push(new Uint8Array(page.content));
    offset += page.content.length;
  }
  if (offset !== size || signal.aborted) return { ok: false, why: 'failed' };
  const url = URL.createObjectURL(new Blob(pages, { type: kind }));
  return { ok: true, url, release: () => URL.revokeObjectURL(url) };
}

export function otherMacHost(machine: string, client: MawsBridge = ipc): StoreBoardHost {
  const own = windowTaskBoardHost();
  return storeBoardHost({
    machine,
    copy: otherMacs,
    acts: {
      press: (act) => otherMacs.press(act),
      again: otherMacs.again,
      cancelPress: otherMacs.cancel,
      upload: () => Promise.reject(new Error('A file cannot be sent to another Mac yet.')), // never asked for: `takesFiles` is false
    },
    frames: { frame: (document) => own.frame!(document), open: (href) => own.open!(href) },
    openLink: own.openLink,
    diagrams: true,
    defers: false,
    file: (record, sha256, kind, signal) => readOtherFile(client, machine, record, sha256, kind, signal),
    log: (line, error) => console.warn(`[other-macs] ${line}`, error),
  });
}

const hosts = new Map<string, { host: StoreBoardHost; openPath: NonNullable<StoreBoardHost['openPath']> }>();
function hostOf(machine: string) {
  let held = hosts.get(machine);
  if (held === undefined) {
    held = { host: otherMacHost(machine), openPath: (path, line, session, options) => openTaskPath(session, path, line, machine as MachineRef, options) };
    hosts.set(machine, held);
  }
  return held;
}

/**
 * The Mac's host with what the board draws from it read now, so a page that hands the board a new one when the Mac's part
 * moves has it drawn again; every function is the window's one. `linked`: there is a link to the Mac now, without which a
 * path opens nothing.
 */
export function shownHost(mac: OtherMac, linked: boolean, writerHere: (session: string) => boolean): StoreBoardHost {
  const { host, openPath } = hostOf(mac.ref);
  const opens = linked && latestSession(useSessions.getState().records, mac.ref as MachineRef) !== null;
  return {
    newKey: host.newKey,
    press: host.press,
    again: host.again,
    cancel: host.cancel,
    current: host.current,
    wakesMawsSessions: host.wakesMawsSessions,
    takesReopen: host.takesReopen,
    takesFiles: host.takesFiles,
    takesDefer: host.takesDefer,
    takesDismiss: host.takesDismiss,
    markdown: host.markdown,
    openLink: host.openLink,
    file: host.file,
    frame: host.frame,
    open: host.open,
    admit: host.admit,
    stage: host.stage,
    writerHere,
    ...(opens ? { openPath } : { pathClosed: TASKS.pathElsewhere(mac.name) }),
  };
}
