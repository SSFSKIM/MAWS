// The toolbar, which is also the window's title bar (`titleBarStyle: 'hiddenInset'`, §3; mockup 01): a drag region
// with the traffic lights' 78 px clearance and the sidebar's toggle across the sidebar's width,
// the focused pane's active tab as the title (with the branch chip on a session; the word cut, W4, took the project chip
// left of the tabs, whose room the tabs and the surface icons take), the session
// actions menu and the panel toggle, then, at the title bar's own right end, the usage slot (UX wave U7b, O-47: the ring,
// after the surface icons and outside their overflow; on a page too, where it stands at the window's right edge).
// Every control is `no-drag`, so clicks reach it rather than moving the window.
// UX wave U7b (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M5 decision 5): while a
// page is open the title bar spans to the window's right edge and holds, after the sidebar's button, Back and
// the page's name (the page's level-1 heading) where the chip and the strip were. The chip, the surface icons and the
// session menu are not drawn; the two slots the strips mount in stay mounted, invisible and inert, so a strip keeps its
// scroll and its "+" is not drawn either.
import { preserveSubmenuPointer } from '@artifacts/ui/menu-pointer';
import { type ReactNode } from 'react';
import { DropdownMenu } from 'radix-ui';
import type { AppSessionId } from '@shared/graph/ids';
import type { Destination } from '@shared/ipc/schema/layout';
import { runAction } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { activeTab, currentSet } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { ChevronLeftIcon, IconButton, SidebarIcon } from './IconButton';
import { NamedGlyph } from '../ui/glyph';
import { RefusedMenuItem } from '../ui/refused-menu-item';
import { DESTINATION } from '../destination/copy';
import { PAGE_TITLE_ID } from '../destination/DestinationPage';
import { FleetBar } from '../fleet-page/FleetBar';
import { PageAsTab } from '../pages/ways';
import { useShellGeometry, useShellView } from './shell-view';
import { useZoom } from '../stores/zoom'; // UX wave U6b-5b
import { useSlot } from './slots';
import { mountChromeTabs } from '../main/chrome-tabs';
import { SurfaceRow } from '../panel/SurfaceRow';
import { runSessionAction, SESSION_ACTIONS, sessionActionsFor, useSessionActionEnabled, type SessionActionId } from './session-actions';
import { useLaneAState } from '../stores/lane-a'; // P5 O9 M5
import { useRemoteLaneA } from '../lane-a/remote-session'; // P5 O9 M9
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9 M9
import { isRemoteLaneB } from '../lane-b/remote-session'; // P5 O7 M2
import { useReaderRowsOf } from '../lane-b/reader-rows'; // P5 O8 M6a
import { useSessionActionUnavailable } from '../lane-b/remote-unavailable'; // the UX wave, U9
import { openAddOwner, openShare, useCanAddOwner, useCanShare } from '../sessions/share/target'; // P5 O8 M6b, M5b
import { OWNER, SHARE } from '../sessions/share/copy'; // P5 O8 M6b, M5b
import { OpenInSubmenu } from '../open-in/OpenInMenu'; // UX wave U6b-4a
import { useOtherMachine } from '../open-in/open'; // UX wave U6b-4a
import { readable, useWhileShown } from './shown'; // perf-under-load M7
import { ON } from '../machine/beside/on-words';
import { useMachines } from '../stores/machines'; // RW11 H1
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

// The room the usage ring takes from the surface icons' count: its 28 px button (UX wave U7b, M7 decision 1).
const USAGE_RING_ROOM = 28;
// UX wave U6b-5b (placement 5; its Decision Log 18): the traffic lights keep 78 window points clear, which is 78 ÷ the
// window's zoom CSS pixels, and the leading box holds that clearance, its 28 px button and its 12 px of right padding:
// 118 at 100 %. It is never narrower than that at any zoom, the sidebar's width or not.
const LIGHTS_CLEAR_PT = 78;
const LEADING_CONTROLS = 28 + 12;
const leadingFloor = (zoom: number) => Math.ceil(LIGHTS_CLEAR_PT / zoom) + LEADING_CONTROLS;

export function Toolbar() {
  const geometry = useShellGeometry();
  const overlay = useShellView((s) => s.sidebarOverlay);
  const tab = useLayout((s) => activeTab(s.main));
  const destination = useLayout((s) => s.destination); // UX wave U7b
  const appSessionId = tab?.kind === 'session' ? tab.appSessionId : null;
  const split = useLayout((s) => currentSet(s.main).panes.length === 2);
  // Budget against the grid's actual header, not the window: a full-height surface can leave only 360px.
  // Preserve a usable, scrolling strip (including New chat) before allocating optional chrome controls.
  const zoom = useZoom((s) => s.factor); // UX wave U6b-5b
  const leading = Math.max(geometry.sidebar, leadingFloor(zoom));
  const stripRoom = split ? 400 : 284;
  const controlsRoom = geometry.chrome - leading - 16 - stripRoom;
  const surfaceIcons = Math.max(0, Math.floor((controlsRoom - 28 - USAGE_RING_ROOM) / 30));
  const Usage = useSlot('topBarEnd');

  return (
    <header data-toolbar className={`${geometry.sharedHeader || destination !== null ? 'col-start-1 col-span-3' : 'col-span-2'} row-start-1 flex h-(--toolbar-h) min-w-0 items-center border-b border-border bg-bg select-none [-webkit-app-region:drag]`}>
      <div
        className={`flex h-full shrink-0 items-center justify-end pr-3 pl-[calc(78px/var(--app-zoom,1))] ${geometry.sidebar ? 'bg-rail' : ''}`}
        style={{ width: leading }}
      >
        <div className="flex items-center gap-1">
          <IconButton label="Toggle sidebar" action="sidebar.toggle" pressed={geometry.sidebarAside ? overlay : geometry.sidebar > 0} onClick={() => runAction('sidebar.toggle')}>
            <SidebarIcon />
          </IconButton>
        </div>
      </div>
      {destination !== null && <PageTitle destination={destination} />}
      <div ref={mountChromeTabs} data-chrome-tabs inert={destination !== null} className={`flex h-full min-w-0 flex-1 items-stretch ${destination !== null ? 'invisible' : ''}`}>
        <div data-chrome-slot="0" className="contents" />
        <div data-chrome-slot="1" className="contents" />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 px-2">
        {destination !== null && <PageAsTab destination={destination} />}
        {destination === null && <SurfaceRow maxIcons={surfaceIcons} overflowControls={<>
          {appSessionId && <SessionMenuOverflow appSessionId={appSessionId} />}
        </>} />}
        {/* eslint-disable-next-line react-hooks/static-components -- the usage slot is registered once at composition */}
        <Usage />
      </div>
    </header>
  );
}

const UP = 'min-w-0 cursor-default truncate rounded-sm font-semibold outline-focus hover:underline hover:underline-offset-3 focus-visible:outline-2'; // to the page it was opened from

// UX wave U7b: Back and the page's name; Back leaves the page (U6b's history takes it over when it lands). Every page
// draws its name, which labels the page's region (the owner's ruling of 2026-12-22, over the word cut's W6).
function PageTitle({ destination }: { destination: Destination }) {
  const machine = useMachines((s) => (destination.kind === 'machine' ? (s.machines.get(destination.ref)?.name ?? s.left.get(destination.ref)) : undefined)); // RW11 H1: a machine's page has its name
  const name = machine ?? DESTINATION.names[destination.kind];
  if (destination.kind === 'taskBoard') {
    return (
      <div data-page-title className="flex min-w-0 grow-[999] basis-0 items-center gap-1">{/* the tabs keep their mount beside it, unseen, and none of the room */}
        <NamedGlyph label={DESTINATION.back} shortcut={DESTINATION.backChord} onClick={() => useLayout.getState().closeDestination()}>
          <ChevronLeftIcon />
        </NamedGlyph>
        <FleetBar at={destination} headingId={PAGE_TITLE_ID} />
      </div>
    );
  }
  return (
    <div data-page-title className="flex min-w-0 shrink items-center gap-1 pr-2">
      <NamedGlyph label={DESTINATION.back} shortcut={DESTINATION.backChord} onClick={() => useLayout.getState().closeDestination()}>
        <ChevronLeftIcon />
      </NamedGlyph>
      <h1 id={PAGE_TITLE_ID} className="m-0 flex min-w-0 items-baseline text-ui font-semibold text-fg">
        {destination.kind === 'machine' && destination.view !== undefined ? (
          <>
            <button type="button" className={UP} onClick={() => useLayout.getState().openDestination({ kind: 'machine', ref: destination.ref })}>{name}</button>
            <span aria-hidden className="mx-1.5 font-normal text-fg-muted">›</span>
            {destination.add === undefined ? <span className="shrink-0">{DESTINATION.names.customize}</span> : (
              <>
                <button type="button" className={UP} onClick={() => useLayout.getState().openDestination({ kind: 'machine', ref: destination.ref, view: 'customize' })}>{DESTINATION.names.customize}</button>
                <span aria-hidden className="mx-1.5 font-normal text-fg-muted">›</span>
                <span className="shrink-0">{ON.addTitle}</span>
              </>
            )}
          </>
        ) : <span className="min-w-0 truncate">{name}</span>}
      </h1>
    </div>
  );
}

// §5.1's session actions for the session on screen, as its sidebar menus offer them (`sessionActionsFor`: a
// foreign-live session has none here); "Open" and "Open in new tab" are left out because it is the open tab. A session
// with no record (an unstarted one) offers nothing yet, and with nothing to offer the menu is disabled. P5 O9 M9:
// another machine's terminal session (a listed lane A row, no record here) offers Take over, disabled in place with the
// reason its controls port gives (Q2: a gap is shown where the control would be). P5 O8 M6b: and Share, for a session you
// own, listed or a record. P5 O8 M5b: and Add owner after it, for the session's owners (`useCanAddOwner`).
// UX wave U6b-4a: Open in, after the session's actions and before Share, for a record and for another machine's terminal
// session (drawn disabled there, saying where the folder is).
function SessionMenuOverflow({ appSessionId }: { appSessionId: AppSessionId }) {
  const record = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId));
  const bridged = useLaneAState(appSessionId)?.bridge === 'live'; // P5 O9 M5: Take over and Fork for a bridged terminal session
  const remote = useRemoteLaneA(appSessionId) && !record;
  const controls = useSessionControls(appSessionId);
  const remoteReading = useReaderRowsOf(appSessionId) !== 'refused'; // P5 O8 M6a
  const shareable = useCanShare(appSessionId); // P5 O8 M6b
  const ownable = useCanAddOwner(appSessionId); // P5 O8 M5b
  const mine = useWhileShown(sessionsStore, (s) => s.listed.get(appSessionId)?.mine ?? false); // the UX wave, U9: the listing's
  const elsewhere = useOtherMachine(appSessionId) !== null; // UX wave U6b-4a: by its address, before any record arrives
  if (remote) {
    const takeOver = controls?.capability('take-over') ?? null;
    return <SessionMenu disabled={false}>
      <SessionMenuItem id="takeOver" appSessionId={appSessionId} label={SESSION_ACTIONS.takeOver} gap={takeOver === null || takeOver.available ? null : takeOver.reason} />
      <OpenInSubmenu appSessionId={appSessionId} menu="dropdown" />
      {shareable && <ShareMenuItem appSessionId={appSessionId} />}
      {ownable && <AddOwnerMenuItem appSessionId={appSessionId} />}
    </SessionMenu>;
  }
  const ids = record ? sessionActionsFor(record, { bridged, remote: isRemoteLaneB(record.appId) /* P5 O7 M2 */, remoteReading, mine }).filter((id) => id !== 'open' && id !== 'openHereMain' && id !== 'openHereSide') : [];
  return <SessionMenu disabled={!record && !shareable && !elsewhere}>
    {record && ids.map((id) => <SessionMenuItem key={id} id={id} appSessionId={record.appId} label={id === 'pin' && record.pinned ? 'Unpin' : SESSION_ACTIONS[id]} />)}
    {(record || elsewhere) && <OpenInSubmenu appSessionId={appSessionId} menu="dropdown" /> /* UX wave U6b-4a: the working folder; disabled for another machine */}
    {shareable && <ShareMenuItem appSessionId={appSessionId} />}
    {ownable && <AddOwnerMenuItem appSessionId={appSessionId} />}
  </SessionMenu>;
}

// P5 O8 M6b: the session's Share sheet, for a session you own (sessions/share/target.ts)
function ShareMenuItem({ appSessionId }: { appSessionId: AppSessionId }) {
  return (
    <DropdownMenu.Item onSelect={() => openShare(appSessionId)} className="flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover">
      {SHARE.menuItem}
    </DropdownMenu.Item>
  );
}

// P5 O8 M5b: the session's Add owner sheet, for its owners (sessions/share/target.ts)
function AddOwnerMenuItem({ appSessionId }: { appSessionId: AppSessionId }) {
  return (
    <DropdownMenu.Item onSelect={() => openAddOwner(appSessionId)} className="flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover">
      {OWNER.menuItem}
    </DropdownMenu.Item>
  );
}

function SessionMenu({ disabled, children }: { disabled: boolean; children: ReactNode }) {
  return <DropdownMenu.Sub>
    <DropdownMenu.SubTrigger onPointerLeave={preserveSubmenuPointer} disabled={disabled} className="flex h-8 items-center rounded-sm px-2 text-ui outline-none data-disabled:text-fg-faint data-highlighted:bg-bg-hover">Session actions</DropdownMenu.SubTrigger>
    <DropdownMenu.Portal><DropdownMenu.SubContent className="z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
      {children}
    </DropdownMenu.SubContent></DropdownMenu.Portal>
  </DropdownMenu.Sub>;
}

const SESSION_ITEM = 'flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';

// `gap`: why the session can't take the action at all (P5 O9 M9), shown in place of the unregistered words; the UX wave,
// U9: else the window's helper's sentence for an act on another machine.
function SessionMenuItem({ id, appSessionId, label, gap: given = null }: { id: SessionActionId; appSessionId: AppSessionId; label: string; gap?: string | null }) {
  const remoteGap = useSessionActionUnavailable(id, appSessionId);
  const gap = given ?? remoteGap;
  const enabled = useSessionActionEnabled(id) && gap === null;
  // board ticket 815: a greyed item keeps the menu's keyboard, its reason its description and its row note
  if (!enabled) return <RefusedMenuItem kit={DropdownMenu} label={label} reason={gap ?? 'Not available here'} className={SESSION_ITEM} />;
  return (
    <DropdownMenu.Item onSelect={() => runSessionAction(id, appSessionId)} className={SESSION_ITEM}>
      {label}
    </DropdownMenu.Item>
  );
}
