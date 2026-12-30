// One app session's sheet as a MAWS window draws it (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md
// §H): the record its summary joins (`selectSheetSession`), its model read while something draws it (`watchSheet`), the
// window's memory of it with the update the components hand (`updateSheetMemory`), the app's host, and why Send is
// replaced, when the door is known not to run, and whether a process holds the session, from its summary. The side sheet, a session's status and the channel's waiting card read
// it alike, so a draft typed in one is the draft in the others.
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q5, Z13, Z15): a
// session of another machine finds its sheet by Z13, with what the sessions' store says of it (`useSheetKey`), and draws
// it from its view: the stubs it sent (`tooLarge`), its door in that machine's name, and `live` and `unreadable` from its
// summary where the machine holds one (none, for a sheet with nothing on it: not known, and readable).
// The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): while main names a record as
// the store's, its sheet is drawn from the copy at the hub, over the same memory (./stored.ts); a session whose record only
// the store has is found by it.
import { useCallback, useEffect, useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { SheetLine } from '@shared/sheet/model';
import { EMPTY_MEMORY, SHEET_WORDS, type DoorSessionSheetProps, type SheetMemory } from '../../sheet';
import { ipc } from '../../ipc/client';
import { useAttention } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { readSheetAgain, selectSheetMemory, selectSheetSessions, selectSheetSummary, updateSheetMemory, useSheets, watchSheet, type SheetSessionKnown, type SheetsState } from '../../stores/sheet';
import { otherMacs } from '../../task-board-app/other-macs';
import { appSheetHost, bytesOf } from './host';
import { SHEET_PICTURES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { pressUploadHash } from '@shared/sheet/store';
import type { SheetHost, StoreSheetHost } from '../../sheet/host';
import { useRemoteUnavailableAs } from '../../lane-b/remote-unavailable';
import { useSheetKnown } from './known';
import { needsHub, otherMacSheetHost, sendThroughHub } from './store-host';
import { copiedOf, noteTried, storedOn, useCarried, useStoreSheet, type StoreMount } from './stored';

export type SessionSheetState =
  | { shown: 'none' } // no record of this session here, or it was read and is gone
  | { shown: 'unreadable' } // a record this build cannot read
  | { shown: 'reading'; session: string }
  | { shown: 'sheet'; session: string; host: SheetMount['host']; mount: SheetMount };

/** What a `SessionSheet` is mounted with, from either road. */
export type SheetMount = { memory: SheetMemory; onMemory(update: (current: SheetMemory) => SheetMemory): void } & (Omit<DoorSessionSheetProps, 'memory' | 'onMemory' | 'focus' | 'density' | 'pinNotes' | 'inView'> | StoreMount);

/**
 * The sheet a drawing of the session shows: `chosen` while it is one of the session's, by its Mac's word or main's of the
 * store; else the session's own (`selectSheetSessions`' first), unless its Mac lists nothing of it and the store draws
 * another record on this row.
 */
export function shownSheet(state: Pick<SheetsState, 'summaries' | 'remote' | 'local'>, appSessionId: AppSessionId, known: SheetSessionKnown | undefined, chosen: string | null, stored: readonly string[]): string | null {
  const own = selectSheetSessions(state, appSessionId, known);
  if (chosen !== null && (own.includes(chosen) || stored.includes(chosen))) return chosen;
  const first = own[0] ?? null;
  if (first !== null && (stored.length === 0 || stored.includes(first) || selectSheetSummary(state, first) !== null)) return first;
  return stored[0] ?? first;
}

const NO_MEMORY_UPDATE = () => {};

const namedPictures = (lines: SheetLine[]) => new Set(lines.flatMap((line) => line.images ?? []));

function withPreviews(host: Pick<SheetHost, 'body'>, pictures: SheetMemory['pictures']): SheetHost['body'] {
  return (session, of) => {
    const held = 'upload' in of ? pictures?.get(of.upload) : undefined;
    return held ? Promise.resolve({ kind: 'image', ...held }) : host.body(session, of);
  };
}

/**
 * `watch`: keep the model read (a drawing on screen); false reads nothing new and draws what the store holds. `chosen`:
 * the sheet key to draw where a caller named one (board 940: the record an item came from, of a continued session's
 * two) while the session still owns it. The side panel follows the session on a rebind; a pinned inspection must
 * retire instead of watching or sending to a different record.
 */
export function useSessionSheet(appSessionId: AppSessionId, watch = true, chosen: string | null = null, onRebind: 'follow' | 'retire' = 'follow'): SessionSheetState {
  // a sheet key: this Mac's engine session id, another machine's address of it; the chosen one while it is this session's
  const known = useSheetKnown(appSessionId);
  const onRow = useAttention((s) => storedOn(s, appSessionId).join('\n')); // H8
  const session = useSheets((s) => {
    const shown = shownSheet(s, appSessionId, known, chosen, onRow === '' ? [] : onRow.split('\n'));
    return onRebind === 'retire' && chosen !== null && shown !== chosen ? null : shown;
  });
  const machine = session !== null && isAddress(session) ? machineOf(session) : null; // another machine's, or null for this Mac's
  const unreadable = useSheets((s) => selectSheetSummary(s, session)?.unreadable ?? false);
  const live = useSheets((s) => selectSheetSummary(s, session)?.live ?? null); // the summary's: the model does not carry it
  const model = useSheets((s) => (session === null ? null : s.models.get(session)));
  const memory = useSheets((s) => (session === null ? EMPTY_MEMORY : selectSheetMemory(s, session)));
  const door = useSheets((s) => (machine === null ? s.door : session === null ? null : (s.views.get(session)?.door ?? null)));
  const tooLarge = useSheets((s) => (machine === null || session === null ? undefined : s.views.get(session)?.tooLarge));
  const where = useMachines((s) => (machine === null ? null : (s.machines.get(machine)?.name ?? machine))); // the machine's name in the roster
  useEffect(() => (session === null || !watch ? undefined : watchSheet(session)), [session, watch]);
  const held = useHeldRecord(appSessionId) !== null; // MAWS issue 1073: a relative path link resolves against its folder
  const paged = useMachines(s => machine !== null && s.machines.get(machine)?.capabilities?.includes(SHEET_PICTURES_CAPABILITY) === true);
  const host = useMemo(() => appSheetHost(appSessionId, ipc, held, paged), [appSessionId, held, paged]);
  const onMemory = useCallback((update: (current: SheetMemory) => SheetMemory) => (session === null ? NO_MEMORY_UPDATE() : updateSheetMemory(session, update)), [session]);
  const stored = useStoreSheet(appSessionId, session, model ?? null, live);
  const { carried, elsewhere } = useCarried(machine === null ? null : session, memory);
  // the link is asked what became of each line of a press this device made, once the memory holds an act of it
  const under = (carried?.presses ?? []).flatMap((press) => (press.lines ?? []).flatMap((line) => (memory.acts.some((act) => act.key === line.key) ? [line.key] : []))).join('\n');
  const reads = watch && stored === null && under !== '';
  useEffect(() => {
    if (reads && session !== null) readSheetAgain(session);
  }, [reads, session, under]);
  // what the link ended here is so for every window, for main's count, and for the store's sheet
  const ended = (carried?.presses ?? []).flatMap((press) => (press.mine === true && memory.over?.has(press.key) === true ? [press.key] : [])).join('\n');
  useEffect(() => {
    if (ended !== '') for (const press of ended.split('\n')) void otherMacs.note(press, 'over').catch((error: unknown) => console.warn('[sheet] a press the link ended', error));
  }, [ended]);
  const pictures = memory.pictures;
  const unavailableUpload = useRemoteUnavailableAs('add a picture', appSessionId, 'sheet.uploadPart');
  const hub = useMemo((): StoreSheetHost | null => {
    if (!machine) return null;
    const original = otherMacSheetHost(machine);
    return {
      ...original,
      elsewhereName: where ?? machine,
      body: withPreviews(original, pictures),
      async press(of, lines, shown, tried) {
        for (const path of namedPictures(lines)) {
          const picture = pictures?.get(path);
          if (!picture) continue;
          const hash = await otherMacs.upload(machine, bytesOf(picture.data));
          if (pressUploadHash(path) !== hash) throw new Error('The picture could not be uploaded.');
        }
        return original.press(of, lines, shown, tried);
      },
    };
  }, [machine, pictures, where]);
  const linked = useMemo(() => {
    if (machine === null || !hub) return host;
    const send: SheetHost['send'] = async (of, lines) => {
      const queued = new Set(model?.open.flatMap(q => q.queued?.images ?? []));
      if (needsHub(lines, pictures, queued)) return sendThroughHub(hub, of, lines, copiedOf(session)?.sheet.shown ?? null, where ?? machine);
      for (const path of namedPictures(lines)) {
        const picture = pictures?.get(path);
        if (!picture) continue;
        const saved = await ipc.invoke('sheet.upload', { session: of, ...picture }, { machine });
        if (!saved.ok) return { ok: false, why: 'failed', message: saved.error.message };
        if (!saved.value.ok) return { ok: false, why: memory.sending?.unsure ? 'failed' : 'refused', message: saved.value.why };
        if (saved.value.path !== path) return { ok: false, why: 'refused', message: 'The picture could not be confirmed.' };
      }
      const noted = session === null ? null : noteTried(session, lines);
      return noted === null ? host.send(of, lines) : noted.then(() => host.send(of, lines));
    };
    return { ...host, send, elsewhereName: where ?? machine, body: withPreviews(host, pictures),
      ...(unavailableUpload && { saveImage: async () => ({ ok: false as const, why: unavailableUpload }) }) };
  }, [host, hub, machine, model, memory.sending?.unsure, pictures, session, where, unavailableUpload]);
  if (session === null) return { shown: 'none' };
  if (stored !== null && hub !== null) return { shown: 'sheet', session, host: hub, mount: { ...stored, host: hub, memory, onMemory } };
  if (unreadable) return { shown: 'unreadable' };
  if (model === undefined) return { shown: 'reading', session };
  if (model === null) return { shown: 'none' };
  const unavailable = door !== null && door.known && !door.available ? (where === null ? SHEET_WORDS.unavailable : SHEET_WORDS.unavailableOn(where)) : null;
  return { shown: 'sheet', session, host: linked, mount: { model, memory, onMemory, host: linked, unavailable, live, ...(tooLarge !== undefined && { tooLarge }), ...(carried !== undefined && { carried }), ...(elsewhere !== undefined && { elsewhere }) } };
}
