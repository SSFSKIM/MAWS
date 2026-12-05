// The signed-in page's shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; ux-wave's answers 1,
// 2, 4 to 7, 9 and 10). From the top: the local page's bar (its `Frame`, apps/sheet-page/src/frame/Frame.tsx): the page's
// name, where the person is (the place's name, and inside a record the way back), and the quiet menu at the right, with
// who is signed in, the notifications' lasting entry and the sign-out; the Band under it, which says only that the page
// is not connected; then the place. Wide, one sidebar at the left lists the places, as the app's sidebar lists its rows;
// narrow, a bar at the foot does, hidden inside a record, where the top bar's way back serves. The notifications' ask is
// a row shown once at the top of the first place's list. Both bars are padded by the safe area's insets, for the
// installed app; one breakpoint, on the window (`SHELL_WIDE_PX`).
import { DropdownMenu } from 'radix-ui';
import { useState, useSyncExternalStore } from 'react';
import { GLYPH_BUTTON, NamedGlyph } from '../../../../src/renderer/src/ui/glyph';
import type { Route } from '../addresses';
import type { PushController } from '../push/push';
import type { LiveCopy } from '../store/copy';
import { ShellContext, type ShellReads } from './context';
import { NOTIFY, SHELL } from './copy';
import { MenuIcon } from './icons';
import { PageLink } from './link';
import { inRecord, listOf, PLACES, placeOf, SHELL_WIDE_PX, type Place } from './places';
import type { Router } from './router';

export type ShellProps = { router: Router; copy: LiveCopy; push: PushController; email: string; signingOut: boolean; onSignOut(): void };

const WIDE = `(min-width: ${SHELL_WIDE_PX}px)`;
const subscribeWide = (changed: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const isWide = () => matchMedia(WIDE).matches;

/** Whether the notifications' ask was answered, either way, in this browser: it is shown once. */
const ASKED = 'fleet.notifications-asked';
const answered = () => {
  try {
    return localStorage.getItem(ASKED) !== null;
  } catch {
    return false;
  }
};
const markAnswered = () => {
  try {
    localStorage.setItem(ASKED, new Date().toISOString());
  } catch {
    // a browser that keeps nothing asks again next time
  }
};

const MENU = 'z-50 min-w-56 max-w-[calc(100vw-16px)] rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const MENU_ITEM = 'flex min-h-(--row-h) cursor-default items-center rounded-sm px-2.5 py-1 outline-none select-none pointer-coarse:min-h-11 data-disabled:text-fg-muted data-highlighted:bg-bg-hover';
const QUIET_LINK = 'flex-none rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center focus-visible:outline-2';
const PLACE_ROW = 'flex items-center rounded-sm px-2.5 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current=page]:bg-bg-active aria-[current=page]:font-medium';

function Menu({ email, push, signingOut, onSignOut }: Pick<ShellProps, 'email' | 'push' | 'signingOut' | 'onSignOut'>) {
  const state = useSyncExternalStore(push.subscribe, push.state);
  const busy = useSyncExternalStore(push.subscribe, push.busy);
  const entry = NOTIFY.entry(state, busy);
  const act = () => {
    markAnswered();
    if (state.kind === 'on') void push.disable();
    else if (state.kind === 'unsynced') void push.retry();
    else void push.enable();
  };
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <NamedGlyph label={SHELL.menu} className={`${GLYPH_BUTTON} pointer-coarse:size-11`}>
          <MenuIcon />
        </NamedGlyph>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
          <DropdownMenu.Label className="truncate px-2.5 py-1.5 text-ui-sm text-fg-muted">{SHELL.who(email)}</DropdownMenu.Label>
          <DropdownMenu.Item data-notifications={state.kind} className={MENU_ITEM} disabled={!entry.acts} onSelect={act}>
            {entry.label}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={MENU_ITEM} disabled={signingOut} onSelect={onSignOut}>
            {signingOut ? SHELL.signingOut : SHELL.signOut}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Bar({ route, place, copy, ...menu }: { route: Route; place: Place | null; copy: LiveCopy } & Pick<ShellProps, 'email' | 'push' | 'signingOut' | 'onSignOut'>) {
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const record = place !== null && inRecord(route) && (route.at === 'task' || route.at === 'sheet') ? route : null;
  const machineName = record === null ? null : (machines.find((m) => m.ref === record.machine)?.name ?? record.machine);
  return (
    <header
      data-fleet-bar=""
      className="flex h-[calc(var(--toolbar-h)+env(safe-area-inset-top))] flex-none items-center gap-3 border-b border-border bg-bg pt-[env(safe-area-inset-top)] pr-2 pl-[max(1rem,env(safe-area-inset-left))]"
    >
      <span className="flex-none font-medium">{SHELL.name}</span>
      <nav aria-label={SHELL.where} className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap text-fg-muted">
        {record !== null && place !== null ? (
          <>
            <PageLink to={listOf(route)} className={QUIET_LINK}>
              {place.title}
            </PageLink>
            <span aria-hidden className="flex-none text-fg-faint">
              /
            </span>
            <span className="min-w-0 truncate text-fg">{machineName}</span>
          </>
        ) : (
          <span>{place?.title ?? SHELL.elsewhere.heading}</span>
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

function Sidebar({ current }: { current: Place | null }) {
  return (
    <nav aria-label={SHELL.places} data-fleet-sidebar="" className="flex w-(--sidebar-w) flex-none flex-col gap-0.5 border-r border-border p-2">
      {PLACES.map((place) => (
        <PageLink key={place.id} to={place.address} current={place === current} className={`${PLACE_ROW} h-(--row-h) pointer-coarse:h-11`}>
          {place.title}
        </PageLink>
      ))}
    </nav>
  );
}

function FootBar({ current }: { current: Place | null }) {
  return (
    <nav aria-label={SHELL.places} data-fleet-foot="" className="flex flex-none gap-1 border-t border-border bg-bg px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
      {PLACES.map((place) => (
        <PageLink key={place.id} to={place.address} current={place === current} className={`${PLACE_ROW} h-11 flex-1 justify-center`}>
          {place.title}
        </PageLink>
      ))}
    </nav>
  );
}

function Ask({ push, onDone }: { push: PushController; onDone(): void }) {
  return (
    <div data-testid="notifications-ask" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-bg-raised px-4 py-2">
      <span className="min-w-0 flex-1 basis-56">{NOTIFY.ask.what}</span>
      <button
        type="button"
        onClick={() => {
          onDone();
          void push.enable();
        }}
        className="flex h-7 items-center rounded-sm bg-accent px-3 font-medium text-bg outline-accent pointer-coarse:h-11 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {NOTIFY.ask.on}
      </button>
      <button type="button" onClick={onDone} className="rounded-sm px-2 text-fg-muted outline-accent pointer-coarse:min-h-11 hover:text-fg focus-visible:outline-2">
        {NOTIFY.ask.notNow}
      </button>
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

export function Shell({ router, copy, push, ...menu }: ShellProps) {
  const route = useSyncExternalStore(router.subscribe, router.route);
  const wide = useSyncExternalStore(subscribeWide, isWide);
  const down = useSyncExternalStore(copy.subscribe, copy.feedDown);
  const pushState = useSyncExternalStore(push.subscribe, push.state);
  const [asked, setAsked] = useState(answered);
  const place = placeOf(route);
  const reads: ShellReads = { copy, go: router.go };
  const asking = !asked && pushState.kind === 'off' && place === PLACES[0] && !inRecord(route);
  return (
    <ShellContext.Provider value={reads}>
      <div data-fleet-page="" data-fleet-shell={wide ? 'wide' : 'narrow'} data-place={place?.id ?? 'elsewhere'} className="flex h-full flex-col bg-bg text-ui text-fg">
        <Bar route={route} place={place} copy={copy} push={push} {...menu} />
        {down && <Band />}
        <div className="flex min-h-0 flex-1">
          {wide && <Sidebar current={place} />}
          <main className="min-h-0 min-w-0 flex-1 overflow-auto pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
            {asking && (
              <Ask
                push={push}
                onDone={() => {
                  markAnswered();
                  setAsked(true);
                }}
              />
            )}
            {place === null ? <Elsewhere /> : <place.View route={route} />}
          </main>
        </div>
        {!wide && !inRecord(route) && <FootBar current={place} />}
      </div>
    </ShellContext.Provider>
  );
}
