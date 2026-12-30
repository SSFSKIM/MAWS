// The attention derivations (C5 execution document, Interfaces "Derivations"; residue *Needs-you ordering and
// grouping*). One attention table feeds the sidebar row, the tab glyph, the Fleet page and the OS notification
// (§5.7); these are its pure readings, testable without React.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { ForeignHolder, SessionRecord } from '@shared/graph/session';
import { isActionable, waits } from '@shared/attention/kinds';
import { isSheetItem } from '@shared/attention/sheet-item';
import { askedOnce } from '@shared/attention/waiting';
import { displayTitle, listedTitle } from '../sessions/title';

// The kinds and the one predicate of waiting are shared with main's notifier and dock badge (`@shared/attention/kinds`,
// UC-1); import `waits` from there.
export { ACTIONABLE_KINDS, isActionable } from '@shared/attention/kinds';

// P5 O7 M6: `greyed`, a row of a machine whose attention main holds greyed (its link went down, and no snapshot has come
// since): drawn, never counted.
// The question sheet's C3 M4 (the look's L5): `calm`, a row whose waiting items are all sheet questions, running or
// stopped (the composite's §8.1: no sheet question marks a session as stopped on the human): its mark is drawn in the
// calm tone. Counted as any row is.
export interface NeedsYouRow { appSessionId: AppSessionId; oldest: AttentionItem; count: number; tier: 1 | 2; greyed?: true; calm?: true }

// L5, as the composite's writer reached it (2026-11-27): every mark or count that stands for sessions waiting on the
// person is calm when everything it counts is a sheet question, and in today's tone as soon as one counted item is
// anything else. The rule is here alone: `calmWaiting` for one session's items (its row, its glyph, its tab's mark),
// `waitingTone` for a mark over several (a project's count, a full tab strip's), each counted one calm or not.
export const calmWaiting = (items: readonly AttentionItem[]): boolean => {
  const open = items.filter(waits);
  return open.length > 0 && open.every((item) => isSheetItem(item.id));
};
export type WaitingTone = 'calm' | 'warning';
export const waitingTone = (counted: readonly { calm?: true }[]): WaitingTone => (counted.length > 0 && counted.every((one) => one.calm === true) ? 'calm' : 'warning');
export const WAITING_TONE_CLASS: Record<WaitingTone, string> = { calm: 'text-info', warning: 'text-warning' };

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "Counting without a record"): what stands in for
// a record (another machine's listed rows, by address) and the sessions whose items are greyed.
export interface NeedsYouContext {
  listed?: ReadonlyMap<AppSessionId, { title: string }>;
  greyed?: ReadonlySet<AppSessionId>;
  /** The hosted store's H8: of the greyed sessions' items, those that can be answered all the same. */
  answerable?: ReadonlySet<AttentionId>;
}
const NONE_LISTED: ReadonlyMap<AppSessionId, { title: string }> = new Map();
const NONE_GREYED: ReadonlySet<AppSessionId> = new Set();

const at = (item: AttentionItem) => Date.parse(item.createdAt); // ISO strings of different precision do not compare as text
const oldestOf = (items: AttentionItem[]) => items.reduce((a, b) => (at(b) < at(a) ? b : a));

// One row per session with an open item: tier 1 if any is actionable, else tier 2 (held peer messages only); the row
// shows the oldest item of its tier. Order: tier, then longest wait, then title. Archived sessions, and sessions whose
// record has not arrived yet, have no row. P5 O7 M6: another machine's session with no record has its row when it is
// listed (the listing stands in for the record, its title for the record's), and greyed rows come after every live one.
// The item a session's Needs-you row stands for: the oldest open item of its highest tier (actionable before held
// messages), with the tier and the open count; null when nothing is open. The sidebar's tree row shows the same item.
export function waitingItem(items: AttentionItem[]): Omit<NeedsYouRow, 'appSessionId'> | null {
  const open = askedOnce(items.filter(waits));
  if (open.length === 0) return null;
  const actionable = open.filter(isActionable);
  const tier = actionable.length > 0 ? 1 : 2;
  return { oldest: oldestOf(tier === 1 ? actionable : open), count: open.length, tier };
}

export function needsYou(
  bySession: Map<AppSessionId, AttentionItem[]>,
  records: ReadonlyMap<AppSessionId, SessionRecord>,
  { listed = NONE_LISTED, greyed = NONE_GREYED, answerable }: NeedsYouContext = {},
): NeedsYouRow[] {
  const rows: NeedsYouRow[] = [];
  for (const [appSessionId, items] of bySession) {
    const record = records.get(appSessionId);
    if (record ? record.archived : !listed.has(appSessionId)) continue;
    // H8: a greyed session's row stands for what of it can be answered now, where anything can; else for what is greyed
    const live = !greyed.has(appSessionId) ? items : answerable === undefined ? [] : items.filter((item) => answerable.has(item.id));
    const stands = waitingItem(live) === null ? items : live;
    const waiting = waitingItem(stands);
    if (waiting) rows.push({ appSessionId, ...waiting, ...(stands !== live && { greyed: true as const }), ...(calmWaiting(stands) && { calm: true as const }) });
  }
  const title = (id: AppSessionId) => {
    const record = records.get(id);
    const row = record === undefined ? listed.get(id) : undefined;
    return row === undefined ? displayTitle(record) : listedTitle(row);
  };
  return rows.sort(
    (a, b) =>
      Number(a.greyed ?? false) - Number(b.greyed ?? false) ||
      a.tier - b.tier ||
      at(a.oldest) - at(b.oldest) ||
      title(a.appSessionId).localeCompare(title(b.appSessionId)),
  );
}

// ⌘⇧J: the oldest row that is not the current session (§5.7 sends it to the oldest item), so from any row but the
// first it goes to the first, and from the first to the second; a single row is its own answer.
// P5 O7 M6: a greyed row is never the answer.
export function nextNeedsYou(rows: NeedsYouRow[], currentAppId: AppSessionId | null): NeedsYouRow | null {
  const live = rows.filter((row) => !row.greyed);
  return live.find((row) => row.appSessionId !== currentAppId) ?? live[0] ?? null;
}

// P5 O9 M5: the line for a foreign session driven through its bridge, the hover card's and the pane tab's marker's title
// (`held`: a background job's own line); the word cut (C130): who runs it, with no word on the bridge
export const BRIDGED_LINE = (held: string | null) => (held === null ? 'Running in Terminal' : `Running as ${held}`);

// Who holds a foreign-live session (D-12), as a row or card names it; null for any other holder. A background job reads
// by the short id `claude --bg` printed (`bg · <short>`, as C10's toasts name it), its pid only when no id is known.
export function holderLine(record: SessionRecord): string | null {
  const { holder } = record;
  return holder.kind === 'terminal' || holder.kind === 'background_job' ? foreignLine(holder) : null;
}

function foreignLine(holder: ForeignHolder): string {
  if (holder.kind === 'terminal') return `Terminal · pid ${holder.pid}`;
  if (holder.jobId !== null) return `bg · ${holder.jobId}`;
  return holder.pid === null ? 'Background job' : `bg · pid ${holder.pid}`;
}

// The word cut (W75): who runs a foreign-live session, as the sidebar's hover card and a session's status say it, with no
// pid: "Running in Terminal", a background job by the short id `claude --bg` printed, else "Background job"; null for any
// other holder. Session info keeps the pid (`holderLine`).
export function heldLine(record: SessionRecord): string | null {
  const { holder } = record;
  if (holder.kind === 'terminal') return BRIDGED_LINE(null);
  if (holder.kind !== 'background_job') return null;
  return holder.jobId !== null ? `bg · ${holder.jobId}` : heldLineOf(holder.kind);
}
/** RW10 G3: the same by what another machine told of who runs it. */
export const heldLineOf = (kind: string | null | undefined): string | null => (kind === 'terminal' ? BRIDGED_LINE(null) : kind === 'background_job' ? 'Background job' : null);

// W7 (charter §4.3 as amended 2026-10-01): who else holds a session MAWS runs (the contested state), as the glyph, the
// tab and Session info name it; null when MAWS alone holds it, or does not hold it.
export function contestLine(record: SessionRecord): string | null {
  const { holder } = record;
  return holder.kind === 'self' && holder.contestedBy !== undefined ? foreignLine(holder.contestedBy) : null;
}
