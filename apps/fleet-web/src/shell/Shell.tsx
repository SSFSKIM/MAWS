// The signed-in page's shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; ux-wave's answers 1,
// 2, 4 to 7, 9 and 10). From the top: the local page's bar (its `Frame`, apps/sheet-page/src/frame/Frame.tsx): the page's
// name, where the person is (the place's name, and inside a record the way back), and the quiet menu at the right, with
// who is signed in, the notifications' lasting entry and the sign-out; the Band under it, which says only that the page
// is not connected; then the place. Wide, one sidebar at the left lists the places, as the app's sidebar lists its rows;
// narrow, a bar at the foot does, hidden inside a record, where the top bar's way back serves. The notifications' ask is
// a row shown once at the top of the first place's list. Both bars are padded by the safe area's insets, for the
// installed app; one breakpoint, on the window (`SHELL_WIDE_PX`).
//
// FV4 (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2 to G4): the places in R35's order,
// each with its number (R36, none at zero); wide, the sidebar lists Questions, Tasks and Messages above the channels
// (Fleet View's package), with a Mac behind said once at its foot. The trail names the channel or the thread, and its way
// back is where the entry was reached from where a lead said so (G3). A channel's page is a list: the foot bar stays.
import { AlertDialog, DropdownMenu } from 'radix-ui';
import { useState, useSyncExternalStore } from 'react';
import { BehindLines, ChannelList, useReadings } from '../../../../src/renderer/src/fleet';
import { FleetMount } from '../places/fleet/mount';
import { fleetReading } from '../places/fleet/data';
import { GLYPH_BUTTON, NamedGlyph } from '../../../../src/renderer/src/ui/glyph';
import type { PlacesState } from '../places/state';
import type { PushController, PushState } from '../push/push';
import type { LiveCopy } from '@shared/store-client/copy';
import type { Route } from '../addresses';
import { ShellContext, type ShellReads } from './context';
import { NOTIFY, SHELL } from './copy';
import { MenuIcon } from './icons';
import { PageLink } from './link';
import { backLabelOf, channelAt, PLACES, placeOf, type Counts, type Place, type RecordContext } from './places';
import type { Router } from './router';
import { useWide } from './wide';

export type ShellProps = { router: Router; copy: LiveCopy; places: PlacesState; push: PushController; email: string; signingOut: boolean; onSignOut(): void };


const MENU = 'z-50 min-w-56 max-w-[calc(100vw-16px)] rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const MENU_ITEM = 'flex min-h-(--row-h) cursor-default items-center rounded-sm px-2.5 py-1 outline-none select-none pointer-coarse:min-h-11 data-disabled:text-fg-muted data-highlighted:bg-bg-hover';
const QUIET_LINK = 'flex-none rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center focus-visible:outline-2';
const PLACE_ROW = 'flex items-center rounded-sm px-2.5 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current=page]:bg-bg-active aria-[current=page]:font-medium';

/** What a press of the notifications' entry does in `state`. */
function actOn(push: PushController, state: PushState): void {
  push.answerAsk();
  if (state.kind === 'on') void push.disable();
  else if (state.kind === 'unsynced') void push.retry();
  else void push.enable();
}

/** Whether this browser holds a subscription a sign-out turns off. */
const subscribed = (state: PushState) => state.kind === 'on' || (state.kind === 'unsynced' && state.why !== 'browser');

const DIALOG = 'fixed top-1/2 left-1/2 z-50 flex w-[min(360px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border border-border-strong bg-bg-overlay p-5 text-ui text-fg shadow-float';
const DIALOG_BUTTON = 'flex h-8 items-center rounded-sm px-3 outline-accent pointer-coarse:h-11 focus-visible:outline-2 focus-visible:outline-offset-2';

/** The sign-out, confirmed: it turns this browser's notifications off too, which the confirmation says. */
function SignOutConfirm({ open, onOpenChange, notifications, onSignOut }: { open: boolean; onOpenChange(open: boolean): void; notifications: boolean; onSignOut(): void }) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-fg/20" />
        <AlertDialog.Content data-testid="sign-out-confirm" className={DIALOG}>
          <AlertDialog.Title className="m-0 text-[15px] font-semibold">{SHELL.signOutConfirm.heading}</AlertDialog.Title>
          <AlertDialog.Description className="m-0 text-fg-muted">{notifications ? SHELL.signOutConfirm.notifications : SHELL.signOutConfirm.what}</AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel className={`${DIALOG_BUTTON} text-fg-muted hover:bg-bg-hover`}>{SHELL.signOutConfirm.cancel}</AlertDialog.Cancel>
            <AlertDialog.Action className={`${DIALOG_BUTTON} bg-accent font-medium text-bg hover:opacity-90`} onClick={onSignOut}>
              {SHELL.signOut}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function Menu({ email, push, signingOut, onSignOut }: Pick<ShellProps, 'email' | 'push' | 'signingOut' | 'onSignOut'>) {
  const state = useSyncExternalStore(push.subscribe, push.state);
  const busy = useSyncExternalStore(push.subscribe, push.busy);
  const [confirming, setConfirming] = useState(false);
  const entry = NOTIFY.entry(state, busy);
  return (
    <>
    <SignOutConfirm open={confirming} onOpenChange={setConfirming} notifications={subscribed(state)} onSignOut={onSignOut} />
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <NamedGlyph label={SHELL.menu} className={`${GLYPH_BUTTON} pointer-coarse:size-11`}>
          <MenuIcon />
        </NamedGlyph>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
          <DropdownMenu.Label className="truncate px-2.5 py-1.5 text-ui-sm text-fg-muted">{SHELL.who(email)}</DropdownMenu.Label>
          <DropdownMenu.Item data-notifications={state.kind} className={MENU_ITEM} disabled={!entry.acts || signingOut} onSelect={() => actOn(push, state)}>
            {entry.label}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={MENU_ITEM} disabled={signingOut} onSelect={() => setConfirming(true)}>
            {signingOut ? SHELL.signingOut : SHELL.signOut}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    </>
  );
}

function Bar({ place, record, copy, ...menu }: { place: Place | null; record: RecordContext | null; copy: LiveCopy } & Pick<ShellProps, 'email' | 'push' | 'signingOut' | 'onSignOut'>) {
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const here = record === null ? null : 'name' in record.here ? record.here.name : (machines.find((m) => m.ref === (record.here as { machine: string }).machine)?.name ?? record.here.machine);
  return (
    <header
      data-fleet-bar=""
      className="flex h-[calc(var(--toolbar-h)+env(safe-area-inset-top))] flex-none items-center gap-3 border-b border-border bg-bg pt-[env(safe-area-inset-top)] pr-2 pl-[max(1rem,env(safe-area-inset-left))]"
    >
      <span className="flex-none font-medium">{SHELL.name}</span>
      <nav aria-label={SHELL.where} className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap text-fg-muted">
        {record !== null && place !== null ? (
          <>
            <PageLink to={record.back} className={QUIET_LINK}>
              {record.backTitle}
            </PageLink>
            <span aria-hidden className="flex-none text-fg-faint">
              /
            </span>
            <span className="min-w-0 truncate text-fg">{here}</span>
          </>
        ) : (
          // No trail at a place's root (ux-wave): the foot bar and the sidebar say which place
          place === null && <span>{SHELL.elsewhere.heading}</span>
        )}
      </nav>
      <Menu {...menu} />
    </header>
  );
}

/** The Band (the local page's, apps/sheet-page/src/frame/Band.tsx): the one place the page says it is not connected. */
function Band() {
  return (
    <div role="status" data-fleet-band="" className="flex-none border-b border-border bg-bg-hover text-ui text-fg">
      <div className="flex items-start gap-2 px-4 py-2">
        <span aria-hidden="true" className="mt-[7px] size-1.5 flex-none rounded-full bg-fg-faint" />
        <span className="min-w-0">{SHELL.band}</span>
      </div>
    </div>
  );
}

/** A place's number (R36): quiet, no colour, none at zero. */
function Count({ place, counts }: { place: Place; counts: Counts }) {
  const n = place.count(counts);
  return n > 0 ? <span data-fleet-count={place.id} className="ml-1.5 text-fg-faint tabular-nums">{n}</span> : null;
}

/** Wide: Questions, Tasks and Messages, then the channels, and a Mac behind at the foot. */
function Sidebar({ current, counts, route }: { current: Place | null; counts: Counts; route: Route }) {
  return (
    <nav aria-label={SHELL.places} data-fleet-sidebar="" className="flex w-[272px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-border p-2">
      {PLACES.filter((place) => place !== PLACES[0]).map((place) => (
        <PageLink key={place.id} to={place.address} current={place === current} className={`${PLACE_ROW} h-(--row-h) pointer-coarse:h-11`}>
          {place.title}
          <span className="ml-auto">
            <Count place={place} counts={counts} />
          </span>
        </PageLink>
      ))}
      <ChannelList compact current={channelAt(route)} />
      <div className="mt-auto">
        <BehindLines />
      </div>
    </nav>
  );
}

function FootBar({ current, counts }: { current: Place | null; counts: Counts }) {
  return (
    <nav aria-label={SHELL.places} data-fleet-foot="" className="flex flex-none gap-1 border-t border-border bg-bg px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
      {PLACES.map((place) => (
        <PageLink key={place.id} to={place.address} current={place === current} className={`${PLACE_ROW} h-11 flex-1 justify-center`}>
          {place.title}
          <Count place={place} counts={counts} />
        </PageLink>
      ))}
    </nav>
  );
}

/**
 * The one-time ask, a row at the top of the first place's list. Answered, it goes; turned on, it stays until the turning
 * on has an outcome, and where that is not "on" it says why where the ask was, with the way to try again.
 */
function Ask({ push, pressed, onPress, onClose }: { push: PushController; pressed: boolean; onPress(): void; onClose(): void }) {
  const state = useSyncExternalStore(push.subscribe, push.state);
  const busy = useSyncExternalStore(push.subscribe, push.busy);
  if (pressed && !busy && state.kind === 'on') return null;
  const outcome = pressed && !busy && state.kind !== 'reading' ? NOTIFY.entry(state, false) : null;
  return (
    <div data-testid="notifications-ask" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-bg-raised px-4 py-2">
      <span role={outcome ? 'alert' : undefined} className="min-w-0 flex-1 basis-56">
        {busy ? NOTIFY.ask.turningOn : (outcome?.label ?? NOTIFY.ask.what)}
      </span>
      {!busy && (outcome === null || outcome.acts) && (
        <button
          type="button"
          onClick={() => {
            onPress();
            actOn(push, state);
          }}
          className="flex h-7 items-center rounded-sm bg-accent px-3 font-medium text-bg outline-accent pointer-coarse:h-11 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {outcome === null ? NOTIFY.ask.on : NOTIFY.ask.retry}
        </button>
      )}
      {!busy && (
        <button
          type="button"
          onClick={() => {
            push.answerAsk();
            onClose();
          }}
          className="rounded-sm px-2 text-fg-muted outline-accent pointer-coarse:min-h-11 hover:text-fg focus-visible:outline-2"
        >
          {outcome === null ? NOTIFY.ask.notNow : NOTIFY.ask.close}
        </button>
      )}
    </div>
  );
}

function Elsewhere() {
  const first = PLACES[0];
  return (
    <div data-testid="elsewhere" className="flex flex-col items-start gap-2 px-4 py-6">
      <h1 className="m-0 text-[17px] leading-[1.3] font-semibold">{SHELL.elsewhere.heading}</h1>
      <p className="m-0 text-fg-muted">{SHELL.elsewhere.what}</p>
      <PageLink to={first.address} className={QUIET_LINK}>
        {SHELL.elsewhere.to(first.title)}
      </PageLink>
    </div>
  );
}

export function Shell(props: ShellProps) {
  const { router, copy, places } = props;
  const reads: ShellReads = { copy, places, go: router.go, cameFrom: router.from };
  return (
    <ShellContext.Provider value={reads}>
      <FleetMount>
        <Page {...props} />
      </FleetMount>
    </ShellContext.Provider>
  );
}

function Page({ router, copy, places, push, ...menu }: ShellProps) {
  const route = useSyncExternalStore(router.subscribe, router.route);
  const from = useSyncExternalStore(router.subscribe, router.from);
  const wide = useWide();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const { counts } = fleetReading(copy, machines);
  const { fleet, inbox } = useReadings();
  const down = useSyncExternalStore(copy.subscribe, copy.feedDown);
  const pushState = useSyncExternalStore(push.subscribe, push.state);
  // Read once, as the shell is drawn: an ask pressed here stays until its outcome is "on" or it is closed.
  const [askOpen, setAskOpen] = useState(() => !push.asked());
  const [askPressed, setAskPressed] = useState(false);
  const place = placeOf(route);
  // The list's filter can change beside an open task (the wide board's Mac picker), and the way back follows it
  const taskFilter = useSyncExternalStore(places.subscribe, places.taskFilter);
  const channelName = (id: string) => fleet.channels.find((c) => c.id === id)?.name ?? null;
  // The way back's words are read from its address against this member's copy, never from history: an entry's state
  // outlives a sign-out, and a channel's name is a record of the member who was signed in then
  const cameFrom = from === null ? null : { address: from.address, label: backLabelOf(from.address, channelName) };
  const record =
    place?.record(route, {
      taskFilter,
      from: cameFrom,
      channelName,
      conversationName: (machine, session) => inbox.find((c) => c.machine.ref === machine && c.session === session)?.name ?? null,
    }) ?? null;
  // Gone once a sign-out begins: the notifications it retires are not to be turned on again under it.
  const asking = !menu.signingOut && askOpen && place === PLACES[0] && record === null && (askPressed || pushState.kind === 'off');
  return (
    <>
      <div data-fleet-page="" data-fleet-shell={wide ? 'wide' : 'narrow'} data-place={place?.id ?? 'elsewhere'} className="flex h-full flex-col bg-bg text-ui text-fg">
        <Bar place={place} record={record} copy={copy} push={push} {...menu} />
        {down && <Band />}
        <div className="flex min-h-0 flex-1">
          {wide && <Sidebar current={place} counts={counts} route={route} />}
          <main className="min-h-0 min-w-0 flex-1 overflow-auto pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
            {asking && <Ask push={push} pressed={askPressed} onPress={() => setAskPressed(true)} onClose={() => setAskOpen(false)} />}
            {place === null ? <Elsewhere /> : <place.View route={route} />}
          </main>
        </div>
        {!wide && (record === null || record.foot) && <FootBar current={place} counts={counts} />}
      </div>
    </>
  );
}
