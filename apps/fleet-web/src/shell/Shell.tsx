// The signed-in page's shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; ux-wave's answers 1,
// 2, 4 to 7, 9 and 10). From the top: the local page's bar (its `Frame`, apps/sheet-page/src/frame/Frame.tsx): the page's
// name, where the person is (the place's name, and inside a record the way back), and the quiet menu at the right, with
// who is signed in, the notifications' lasting entry and the sign-out; the Band under it, which says only that the page
// is not connected; then the place. Wide, the top bar lists the places, as the local page's does, so a place's own list is
// the one column at the left, and there is no way back where that list stands beside what it opened; narrow, a bar at the
// foot lists them, hidden inside a record, where the top bar's way back serves. The notifications' ask is
// a row shown once at the top of the first place's list. Both bars are padded by the safe area's insets, for the
// installed app; one breakpoint, on the window (`SHELL_WIDE_PX`).
//
// Each place carries its number (R36, none at zero). Questions and Tasks are listed only where some Mac syncs their kind
// (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 6), and with Messages alone there is no list of
// places to choose from, wide or narrow.
import { AlertDialog, DropdownMenu } from 'radix-ui';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useOutline, type Outline } from '../../../../src/renderer/src/sheet';
import { GLYPH_BUTTON, NamedGlyph } from '../../../../src/renderer/src/ui/glyph';
import { waitingIn } from '../places/counts';
import { sheetHeadAt, type SheetHead } from '../places/questions/sheets';
import type { PlacesState } from '../places/state';
import type { PushController, PushState } from '../push/push';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { partCopyOf } from '@shared/store-client/parts';
import { ShellContext, type ShellReads } from './context';
import { NOTIFY, SHELL } from './copy';
import type { Route } from '../addresses';
import { MenuIcon, OutlineIcon } from './icons';
import { PageLink } from './link';
import { PLACES, placeOf, type Counts, type Place, type RecordContext } from './places';
import type { Router } from './router';
import { useWide } from './wide';

/** Whether a sheet's outline stands open on a wide window, kept for this site. */
const OUTLINE_KEY = 'fleet.outline';

/** The tab's title: what waits where the page is, then its name (the local page's `titleOf`). */
function tabTitle(place: Place, counts: Counts, head: SheetHead | null): string {
  const n = head === null ? place.count(counts) : head.open;
  return `${n > 0 ? `(${n}) ` : ''}${head?.title ?? place.title} · ${SHELL.name}`;
}

export type ShellProps = { router: Router; copy: LiveCopy; places: PlacesState; push: PushController; email: string; signingOut: boolean; onSignOut(): void };

const MENU = 'z-50 min-w-56 max-w-[calc(100vw-16px)] rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const MENU_ITEM = 'flex min-h-(--row-h) cursor-default items-center rounded-sm px-2.5 py-1 outline-none select-none pointer-coarse:min-h-11 data-disabled:text-fg-muted data-highlighted:bg-bg-hover';
const QUIET_LINK = 'flex-none rounded-sm text-fg-muted underline decoration-border-strong underline-offset-[3px] outline-accent hover:text-fg pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center focus-visible:outline-2';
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

/** The sheet an address opens, as its bar and its tab name it. */
function headOf(copy: LiveCopy, machines: readonly MachineCopy[], route: Route): SheetHead | null {
  const machine = route.at === 'sheet' ? machines.find((m) => m.ref === route.machine) : undefined;
  return machine === undefined || route.at !== 'sheet' ? null : sheetHeadAt(copy, machine, route.id);
}

function Bar({ record, head, outline, copy, children, ...menu }: { record: RecordContext | null; head: SheetHead | null; outline: Outline | null; copy: LiveCopy; children?: ReactNode } & Pick<ShellProps, 'email' | 'push' | 'signingOut' | 'onSignOut'>) {
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const mac = (ref: string) => machines.find((m) => m.ref === ref)?.name ?? ref;
  const here = record === null ? null : 'name' in record.here ? record.here.name : mac(record.here.machine);
  return (
    <header
      data-fleet-bar=""
      className="flex h-[calc(var(--toolbar-h)+env(safe-area-inset-top))] flex-none items-center gap-3 border-b border-border bg-bg pt-[env(safe-area-inset-top)] pr-2 pl-[max(1rem,env(safe-area-inset-left))]"
    >
      {outline !== null && (
        <NamedGlyph data-outline-toggle="" label={outline.open ? SHELL.hideOutline : SHELL.showOutline} pressed={outline.open} onClick={outline.toggle} className={`${GLYPH_BUTTON} -mr-1 -ml-2`}>
          <OutlineIcon />
        </NamedGlyph>
      )}
      <span className="flex-none font-medium">{SHELL.name}</span>
      <nav aria-label={SHELL.where} className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap text-fg-muted">
        {/* No trail at a place's root (ux-wave): the list of places says which */}
        {record !== null && (
          <>
            <PageLink to={record.back} className={QUIET_LINK}>
              {record.backTitle}
            </PageLink>
            <span aria-hidden className="flex-none text-fg-faint">
              /
            </span>
            {head === null ? (
              <span className="min-w-0 truncate text-fg">{here}</span>
            ) : (
              <>
                <span data-fleet-title="" className="min-w-0 truncate text-fg">
                  {head.title}
                </span>
                {head.stopped && <span className="flex-none text-ui-sm">{SHELL.stopped}</span>}
                <span className="flex-none text-ui-sm max-[900px]:hidden">{here}</span>
              </>
            )}
          </>
        )}
      </nav>
      {children}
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

type PlacesProps = { listed: readonly Place[]; current: Place; counts: Counts };

/** The places in the top bar, each a quiet link but the one shown. */
function BarPlaces({ listed, current, counts }: PlacesProps) {
  return (
    <nav aria-label={SHELL.places} data-fleet-bar-places="" className="flex flex-none items-baseline gap-4">
      {listed.map((place) => (
        <span key={place.id} className="whitespace-nowrap">
          <PageLink to={place.address} current={place === current} className={`${QUIET_LINK} aria-[current=page]:font-medium aria-[current=page]:text-fg aria-[current=page]:no-underline`}>
            {place.title}
          </PageLink>
          <Count place={place} counts={counts} />
        </span>
      ))}
    </nav>
  );
}

function FootBar({ listed, current, counts }: PlacesProps) {
  return (
    <nav aria-label={SHELL.places} data-fleet-foot="" className="flex flex-none gap-1 border-t border-border bg-bg px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
      {listed.map((place) => (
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

export function Shell(props: ShellProps) {
  const { router, copy, places } = props;
  const outline = useOutline(OUTLINE_KEY);
  const reads: ShellReads = { copy, places, outline, go: router.go };
  return (
    <ShellContext.Provider value={reads}>
      <Page {...props} outline={outline} />
    </ShellContext.Provider>
  );
}

function Page({ router, copy, places, push, outline, ...menu }: ShellProps & { outline: Outline }) {
  const route = useSyncExternalStore(router.subscribe, router.route);
  const wide = useWide();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const { projects } = useSyncExternalStore(places.messages.subscribe, places.messages.state);
  const counts: Counts = { ...waitingIn(copy, machines), messages: projects?.reduce((sum, { unread }) => sum + unread, 0) ?? 0 };
  const down = useSyncExternalStore(copy.subscribe, copy.feedDown);
  const pushState = useSyncExternalStore(push.subscribe, push.state);
  // Read once, as the shell is drawn: an ask pressed here stays until its outcome is "on" or it is closed.
  const [askOpen, setAskOpen] = useState(() => !push.asked());
  const [askPressed, setAskPressed] = useState(false);
  const place = placeOf(route);
  const listed = PLACES.filter((each) => each === place || each.kind === null || machines.some((machine) => machine.store && partCopyOf(machine, each.kind!).on));
  const taskFilter = useSyncExternalStore(places.subscribe, places.taskFilter);
  const record = place.record(route, { taskFilter, projects });
  const head = headOf(copy, machines, route);
  const title = tabTitle(place, counts, head);
  useEffect(() => {
    document.title = title;
  }, [title]);
  // Shown where something would notify, and gone once a sign-out begins: the notifications it retires are not to be
  // turned on again under it.
  const asking = !menu.signingOut && askOpen && place === PLACES[0] && record === null && listed.some(({ pushKinds }) => pushKinds.length > 0) && (askPressed || pushState.kind === 'off');
  return (
    <div data-fleet-page="" data-fleet-shell={wide ? 'wide' : 'narrow'} data-place={place.id} className="flex h-full flex-col bg-bg text-ui text-fg">
      <Bar record={wide && place.beside ? null : record} head={head} outline={outline.wide && head !== null && head.open > 0 ? outline : null} copy={copy} push={push} {...menu}>
        {wide && listed.length > 1 && <BarPlaces listed={listed} current={place} counts={counts} />}
      </Bar>
      {down && <Band />}
      <div className="flex min-h-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
          {asking && <Ask push={push} pressed={askPressed} onPress={() => setAskPressed(true)} onClose={() => setAskOpen(false)} />}
          <div className="min-h-0 flex-1">
            <place.View route={route} />
          </div>
        </main>
      </div>
      {!wide && listed.length > 1 && record === null && <FootBar listed={listed} current={place} counts={counts} />}
    </div>
  );
}
