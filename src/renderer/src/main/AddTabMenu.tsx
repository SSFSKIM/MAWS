// "+" at the end of either row of tabs (session tabs, 2026-12-22): a tool, one of the session's plugin panes (R2), a page of
// the sidebar, or another session's conversation, opened at the end of that row. A tool the space has already, of the kinds it has once, is not
// offered. With no session shown there is nothing for a tool to read, so tools wait for one.
import { DropdownMenu } from 'radix-ui';
import type { SessionRecord } from '@shared/graph/session';
import type { AppSessionId } from '@shared/graph/ids';
import { IconButton, PlusIcon } from '../app/IconButton';
import { GlyphMark } from '../attention/GlyphMark';
import { glyphFor } from '../attention/glyph';
import { PANE_COPY } from '../engine-surface/copy'; // R2
import { openPaneTab, usePanes } from '../engine-surface/panes'; // R2
import { lastActivity } from '../overview/derive';
import { COPY } from '../panel/copy';
import { PAGES } from '../pages/copy';
import { panelHost, usePanelHost, type PanelHostState } from '../panel/host';
import type { SideGroupName } from '../panel/surface-model';
import { SPACE_COPY } from '../shell/copy';
import { openHere } from '../shell/transfer';
import { displayTitle } from '../sessions/title';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { selectListRecords, useSessions } from '../stores/sessions';
import { shownKey, toolRefs, type Place } from '../stores/spaces';
import { useSessionPlace } from './session-place';
import { useState } from 'react';

type Props = { place: 'main'; pane: 0 | 1 } | { place: 'side'; group: SideGroupName };

// The §5.6 order "+" lists tools in; any other registered tool follows in registration order.
// Peers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6) follows Agents.
const MENU_ORDER: readonly string[] = ['subagents', 'peers', 'review', 'terminal', 'files', 'background', 'session-info'];

/** The tools "+" offers, given the ones the space has. */
export function menuTools(tools: PanelHostState['tools'], held: readonly { toolId: string }[]) {
  const rank = (id: string) => (MENU_ORDER.includes(id) ? MENU_ORDER.indexOf(id) : MENU_ORDER.length);
  return [...tools.values()]
    .filter((t) => t.menu !== false && t.offered?.() !== false && (t.multiInstance || !held.some((r) => r.toolId === t.id)))
    .sort((a, b) => rank(a.id) - rank(b.id));
}

const SESSIONS_MAX = 8;
const ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover data-disabled:text-fg-faint';
const HEADING = 'px-2 py-1 text-ui-sm text-fg-faint select-none';
const Separator = () => <DropdownMenu.Separator className="my-1 h-px bg-border" />;

export function AddTabMenu(at: Props) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <IconButton label={COPY.add} className={at.place === 'main' ? 'mx-1 self-center' : ''}>
          <PlusIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={at.place === 'main' ? 'start' : 'end'}
          sideOffset={6}
          // an item that opens through an opener naming no group finds it by the menu's (`panel/host.ts`)
          data-side-group-menu={at.place === 'side' ? at.group : undefined}
          className="z-50 max-h-(--radix-popper-available-height) w-72 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg"
        >
          {open && <Entries at={at} />}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// `place` in a move's terms: the end of the row.
const placeOf = (at: Props): Place => (at.place === 'main' ? { place: 'main', pane: at.pane, index: Number.MAX_SAFE_INTEGER } : { place: 'side', group: at.group });

function Entries({ at }: { at: Props }) {
  const session = useLayout((s) => s.shown);
  const tools = usePanelHost((s) => s.tools);
  const layout = useLayout();
  const panes = usePanes(session);
  const offered = session === null ? [] : menuTools(tools, toolRefs(layout, shownKey(layout)));
  const others = useOtherSessions(session);
  const add = (toolId: string) => {
    const { revealMain } = useLayout.getState();
    if (at.place === 'side') panelHost.addTool(toolId, { appSessionId: session, group: at.group });
    else {
      revealMain();
      panelHost.addTool(toolId, { appSessionId: session, at: { place: 'main', pane: at.pane, index: Number.MAX_SAFE_INTEGER } });
    }
  };
  const pages = offered.filter((tool) => tool.page);
  const item = ({ id, title, icon: ToolIcon }: (typeof offered)[number]) => (
    <DropdownMenu.Item key={id} onSelect={() => add(id)} className={ITEM}>
      <ToolIcon className="size-3.5 shrink-0 text-fg-muted" />
      {title}
    </DropdownMenu.Item>
  );
  return (
    <>
      {session === null && <DropdownMenu.Item disabled className={ITEM}>{COPY.addNoSession}</DropdownMenu.Item>}
      {session !== null && offered.length === 0 && <DropdownMenu.Item disabled className={ITEM}>{tools.size === 0 ? COPY.noTools : COPY.allOpen}</DropdownMenu.Item>}
      {offered.filter((tool) => !tool.page).map(item)}
      {session !== null && panes.length > 0 && (
        <DropdownMenu.Group aria-label={PANE_COPY.menu}>
          <Separator />
          <DropdownMenu.Label className={HEADING}>{PANE_COPY.menu}</DropdownMenu.Label>
          {panes.map((pane) => (
            <DropdownMenu.Item key={pane.id} onSelect={() => openPaneTab(session, pane.id)} className={ITEM}>
              <span className="min-w-0 truncate">{pane.title || pane.id}</span>
              <span className="ml-auto shrink-0 text-ui-sm text-fg-faint">{pane.plugin}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Group>
      )}
      {pages.length > 0 && (
        <DropdownMenu.Group aria-label={PAGES.heading}>
          <Separator />
          <DropdownMenu.Label className={HEADING}>{PAGES.heading}</DropdownMenu.Label>
          {pages.map(item)}
        </DropdownMenu.Group>
      )}
      <DropdownMenu.Group aria-label={SPACE_COPY.otherSession}>
        <Separator />
        <DropdownMenu.Label className={HEADING}>{SPACE_COPY.otherSession}</DropdownMenu.Label>
        {others.length === 0 && <DropdownMenu.Item disabled className={ITEM}>{SPACE_COPY.noOtherSession}</DropdownMenu.Item>}
        {others.map((record) => <SessionItem key={record.appId} record={record} onSelect={() => openHere(record.appId, placeOf(at), { focus: true })} />)}
      </DropdownMenu.Group>
    </>
  );
}

function SessionItem({ record, onSelect }: { record: SessionRecord; onSelect(): void }) {
  const digest = useSessions((s) => s.digests.get(record.appId));
  const pending = useAttention((s) => selectPendingOf(s, record.appId));
  const place = useSessionPlace(record.appId);
  return (
    <DropdownMenu.Item onSelect={onSelect} className={ITEM} textValue={displayTitle(record)}>
      <GlyphMark glyph={glyphFor(record, digest ?? null, pending)} className="w-3.5 shrink-0" />
      <span className="min-w-0 truncate">{displayTitle(record)}</span>
      {place !== null && <span className="ml-auto max-w-24 shrink-0 truncate pl-2 text-ui-sm text-fg-faint">{place}</span>}
    </DropdownMenu.Item>
  );
}

// The sessions shown lately, the last first, then the ones most recently active.
function useOtherSessions(session: AppSessionId | null): SessionRecord[] {
  const recent = useLayout((s) => s.recent);
  const records = useSessions((s) => selectListRecords(s).records);
  const digests = useSessions((s) => s.digests);
  const offered = [...records.values()].filter((record) => !record.archived && record.appId !== session);
  const rank = (record: SessionRecord) => {
    const at = recent.indexOf(record.appId);
    return at === -1 ? Infinity : at;
  };
  return offered.sort((a, b) => (rank(a) === rank(b) ? lastActivity(b, digests.get(b.appId)) - lastActivity(a, digests.get(a.appId)) : rank(a) - rank(b))).slice(0, SESSIONS_MAX);
}
