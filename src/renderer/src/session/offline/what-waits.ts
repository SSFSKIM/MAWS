// What waits in a session whose Mac is offline, and what the main area draws for it (the hosted store's H8, docs/
// doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6, "A session whose Mac is offline"): the sheets the store
// draws, the blocking tasks, and what only its Mac can take. Main says what waits and which of it can be answered
// (../../stores/attention.ts); nothing is judged here.
//
// - With no chat on screen it is the whole of the main area (`page`); over a chat that was read before the Mac went, it
//   stands between the offline line and the chat, which stays as it was. A sheet the side column has in view is not drawn
//   a second time there.
// - When the Mac is back the chat takes the main area, and a sheet stays over it only while the person is at it: the
//   page's until its question has an answer, a chat's while it holds the keyboard or a half-written answer, and either
//   while its answer is on the way or a note on it has not been put away. Leaving the session ends it.
import { useState, useSyncExternalStore } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { isBoardItem } from '@shared/attention/board-item';
import { isActionable } from '@shared/attention/kinds';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';
import { useWindowWidth } from '../../app/regions';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { selectSheetMemory, useSheets } from '../../stores/sheet';
import { useTranscriptStore } from '../../stores/transcript';
import { otherMacs } from '../../task-board-app/other-macs';
import { chatRead, noted, onScreen, ownerOf, useBesideOf, useDrawnInMain } from '../../tools/sheet/owner';
import { storedOn, underWay } from '../../tools/sheet/stored';

export interface WhatWaits {
  page: boolean; // the whole of the main area: there is no chat to show
  full: boolean; // its sheets are drawn in full, as they were when it began
  offline: boolean;
  sheets: readonly string[]; // by sheet key
  elsewhere: number; // the questions of a page whose sheet stands beside it
  tasks: readonly AttentionItem[];
  others: readonly AttentionItem[]; // only its Mac can take these
  unseen: boolean; // the session says that it waits, and nothing here says for what
}

const lines = (joined: string): string[] => (joined === '' ? [] : joined.split('\n'));
const sheetOf = (item: AttentionItem): string | null => {
  const question = isAddress(item.id) ? questionOfItem(item.id) : null;
  return question === null ? null : addressOf(machineOf(item.id), question.session);
};

/** What the main area draws of what waits; null for nothing. `onAt`: the keyboard came to it, or left it. */
export function useWhatWaits(appSessionId: AppSessionId, offline: boolean): { waits: WhatWaits | null; onAt(at: boolean): void } {
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  const stored = useAttention((s) => storedOn(s, appSessionId).join('\n'));
  const saysWaiting = useSessions((s) => s.listed.get(appSessionId)?.state === 'waiting');
  const read = useTranscriptStore(chatRead(appSessionId));
  const [at, onAt] = useState(false);
  const [chat, setChat] = useState(read); // once it is on screen it stays, whatever leaves the stores
  if (read && !chat) setChat(true);
  const [begun, setBegun] = useState<{ sheets: string; full: boolean } | null>(null);

  const keys = [...new Set([...lines(stored), ...lines(begun?.sheets ?? '')])];
  const waiting = new Set(pending.map(sheetOf));
  const under = new Set(lines(useSyncExternalStore(otherMacs.subscribe, () => keys.filter((key) => underWay(key, offline)).join('\n'))));
  const kept = new Set(lines(useSheets((s) => keys.filter((key) => noted(s, key)).join('\n'))));
  const typed = new Set(lines(useSheets((s) => keys.filter((key) => selectSheetMemory(s, key).drafts.size > 0).join('\n'))));
  const told = useAttention((s) => s.offline.has(machineOf(appSessionId)));
  const beside = useBesideOf(appSessionId);
  useWindowWidth(); // what covers the main area turns with it
  const seen = useLayout((s) => onScreen(s, appSessionId));
  const stays = (key: string) => under.has(key) || kept.has(key);

  // The roster and main's word of a Mac come in no fixed order: until both say the same, what was drawn stays
  const away = offline && told;
  const [stood, setStood] = useState(seen && !away); // on screen as its Mac went, and since
  const stands = seen && (!away || stood);
  if (stands !== stood) setStood(stands);
  const owner = ownerOf({ held: begun === null || begun.sheets === '' ? null : begun.full ? 'page' : 'strip', away, chat, main: !seen ? 'no' : stands ? 'stood' : 'came', beside: beside === null ? null : beside.used ? 'used' : 'idle' });
  const stand = away
    ? lines(stored).filter((key) => waiting.has(key) || stays(key))
    : lines(begun?.sheets ?? '').filter((key) => stays(key) || (waiting.has(key) && (offline || begun?.full || at || typed.has(key))));
  const sheets = owner === 'beside' ? [] : stand;

  let waits: WhatWaits | null = null;
  if (offline) {
    const tasks = pending.filter((item) => isBoardItem(item.id));
    // over a chat, a request is drawn in it, where it was asked, and a question of a sheet is not
    const others = pending.filter((item) => isActionable(item) && !isBoardItem(item.id) && (sheetOf(item) === null ? !chat : away && !stand.includes(sheetOf(item)!) && !(owner === 'beside' && beside?.key === sheetOf(item))));
    const elsewhere = !chat && owner === 'beside' ? pending.filter((item) => sheetOf(item) !== null).length : 0;
    const unseen = !chat && saysWaiting && pending.length === 0 && sheets.length === 0;
    if (sheets.length + tasks.length + others.length + elsewhere > 0 || unseen) waits = { page: !chat, full: begun?.full ?? !chat, offline, sheets, elsewhere, tasks, others, unseen };
  } else if (sheets.length > 0) waits = { page: false, full: begun!.full, offline, sheets, elsewhere: 0, tasks: [], others: [], unseen: false };
  const joined = waits?.sheets.join('\n') ?? '';
  if (waits === null ? begun !== null : begun === null || begun.sheets !== joined) setBegun(waits === null ? null : { sheets: joined, full: waits.full });
  useDrawnInMain(appSessionId, { chat, sheets: joined, page: waits?.full === true, stood: stands });
  return { waits, onAt };
}
