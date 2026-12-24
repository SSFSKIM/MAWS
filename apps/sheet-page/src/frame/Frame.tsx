// The page's frame ("The look", frames 2 to 4; F4, F6, F7, F9): a bar of the toolbar's height, the band under it when
// the page is not connected, and under them what the place draws (the views lay out their own column: the overview one
// centred column of the transcript's measure, a session's sheet the whole width the outline leaves). The bar holds, from
// its left: on a session's sheet the outline's button (F9), the page's name, then where the person is: "This Mac" on the
// overview; on a sheet the link back, "All sessions", then the session's title and "stopped" where no process holds it.
// At its right a quiet menu whose one entry unpairs this browser. The bar says nothing of the connection (F4: the band
// does). On the Task Board (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md K18) the page's name is
// "Tasks", then "This Mac"; below 900 px of window, on a task, the link back "All tasks" and the task's title in its
// place, the list standing apart from the card there (K1). At its right, before the menu, a quiet link to the sheet's
// overview, "Sheet", and on the overview the same link back, "Tasks", while the board is on (`tasks`). Messages
// (docs/doperpowers/specs/2026-12-24-messages-page-design.md) stands as the board does, a project in a task's place; each
// of the three places links to the other two.
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { GLYPH_BUTTON, NamedGlyph } from '../../../../src/renderer/src/ui/glyph';
import { BOARD, MESSAGES, PAGE } from '../copy';
import { pathOf, type Place } from '../route';
import { PageLink, plainClick } from './PageLink';
import { Band } from './Band';
import { MenuIcon, OutlineIcon } from './icons';

export interface FrameProps {
  place: Place;
  title?: string | null; // the session's title, on its sheet
  stopped?: boolean; // no process holds the session
  outline?: { open: boolean; toggle(): void }; // the outline's button, on a sheet (F9)
  band?: string | null; // what the band says; null: no band
  tasks?: boolean; // the Task Board is on: the overview links to it (K18)
  navigate(place: Place): void;
  unpair(): void;
  children?: ReactNode;
}

const MENU = 'z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const MENU_ITEM = 'flex h-(--row-h) cursor-default items-center rounded-sm px-2.5 outline-none select-none data-highlighted:bg-bg-hover';

const QUIET_LINK = 'flex-none rounded-sm text-fg-muted underline decoration-border-strong underline-offset-[3px] outline-accent hover:text-fg focus-visible:outline-2';

export function Frame({ place, title = null, stopped = false, outline, band = null, tasks = false, navigate, unpair, children }: FrameProps) {
  const onSheet = place.at === 'sheet';
  const onBoard = place.at === 'board';
  const onMessages = place.at === 'messages';
  // Below 900 px one of a list stands alone: a task of the board, a project of Messages, with the link back to the list
  const alone: { list: Place; back: string } | null = onBoard && place.task !== null ? { list: { at: 'board', task: null }, back: BOARD.allTasks } : onMessages && place.project !== null ? { list: { at: 'messages', project: null }, back: MESSAGES.allProjects } : null;
  const overview: Place = { at: 'overview' };
  return (
    <div className="flex h-full flex-col bg-bg text-ui text-fg">
      <header className={`relative flex h-(--toolbar-h) flex-none items-center gap-3 border-b border-border bg-bg pr-2 ${onSheet ? 'pl-2' : 'pl-4'}`}>
        {onSheet && (
          <NamedGlyph data-outline-toggle="" label={outline?.open ? PAGE.hideQuestions : PAGE.showQuestions} pressed={outline?.open ?? false} onClick={outline?.toggle} className={`${GLYPH_BUTTON} -mr-1`}>
            <OutlineIcon />
          </NamedGlyph>
        )}
        <span className="flex-none font-medium">{onBoard ? BOARD.name : onMessages ? MESSAGES.name : PAGE.name}</span>
        <nav aria-label="Where you are" className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap text-fg-muted">
          {onSheet ? (
            <>
              <a
                href={pathOf(overview)}
                onClick={(event) => {
                  if (!plainClick(event)) return;
                  event.preventDefault();
                  navigate(overview);
                }}
                className="flex-none rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2"
              >
                {PAGE.allSessions}
              </a>
              {title !== null && (
                <>
                  <span aria-hidden className="flex-none text-fg-faint">
                    /
                  </span>
                  <span className="min-w-0 truncate text-fg">{title}</span>
                  {stopped && <span className="flex-none text-ui-sm text-fg-muted">{PAGE.stopped}</span>}
                </>
              )}
            </>
          ) : alone !== null ? (
            <>
              <span className="min-[900px]:hidden flex min-w-0 items-baseline gap-1.5" data-bar-task="">
                <PageLink to={alone.list} navigate={navigate} className={QUIET_LINK}>
                  {alone.back}
                </PageLink>
                {title !== null && (
                  <>
                    <span aria-hidden className="flex-none text-fg-faint">
                      /
                    </span>
                    <span className="min-w-0 truncate text-fg">{title}</span>
                  </>
                )}
              </span>
              <span className="max-[900px]:hidden">{PAGE.thisMac}</span>
            </>
          ) : (
            <span>{PAGE.thisMac}</span>
          )}
        </nav>
        {(onBoard || onMessages) && (
          <PageLink to={overview} navigate={navigate} className={QUIET_LINK}>
            {BOARD.toSheet}
          </PageLink>
        )}
        {(place.at === 'overview' || onMessages) && tasks && (
          <PageLink to={{ at: 'board', task: null }} navigate={navigate} className={QUIET_LINK}>
            {BOARD.toBoard}
          </PageLink>
        )}
        {(place.at === 'overview' || onBoard) && (
          <PageLink to={{ at: 'messages', project: null }} navigate={navigate} className={QUIET_LINK}>
            {MESSAGES.name}
          </PageLink>
        )}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <NamedGlyph label={PAGE.menu}>
              <MenuIcon />
            </NamedGlyph>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={unpair}>
                {PAGE.unpair}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </header>
      {band !== null && <Band text={band} />}
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}
