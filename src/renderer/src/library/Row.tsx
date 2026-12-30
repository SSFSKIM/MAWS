// One artifact in the library (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4; Decision Log 14): its kind's tile,
// its title (pinned marked), a line of facts (the kind, its Space as a chip that shows that Space, its project, "Edited
// <ago> by <You | the session's title | Claude>", and under a search the passage that matched), and the sessions that
// touched it as chips, up to three by last touch, "+N" for the rest, each opening its session beside the library with
// its roles in the tooltip; then the row's menu. The whole row opens the artifact in a main tab of its own; its own
// controls keep their clicks. One tab stop for the list (the caller's roving `current`); the caller moves the keyboard.
import type { KeyboardEvent, MouseEvent } from 'react';
import { actorDisplay } from '@shared/artifacts/actor';
import type { LibraryRow, LibrarySession } from '@shared/ipc/schema/library';
import { formatAgo } from '@shared/app/date-format';
import { PinIcon } from '../app/IconButton';
import { useNow } from '../app/use-now';
import { useLayout } from '../stores/layout';
import { Tip } from '../ui/tip';
import { useOpenArtifact } from './actions';
import { KIND_LABELS, ROW_COPY } from './copy';
import { KindIcon } from './icons';
import { RowContextMenu, RowMenu } from './RowMenu';
import { useOwnsSpaces } from './space-place';
import { useSetLibraryView, useShowSpace } from './view';
import { SEND_TO_COPY } from '../delivery/copy'; // P4-B5
import { latestReceipt, useDelivery } from '../delivery/store'; // P4-B5
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client'; // P4-B5

const SHOWN_SESSIONS = 3;
const CHIP = 'inline-flex h-5 max-w-40 min-w-0 shrink-0 items-center rounded-sm border border-border px-1.5 text-ui-sm text-fg-muted';

const onControl = (event: MouseEvent<HTMLElement>) =>
  event.target !== event.currentTarget && (event.target as HTMLElement).closest('button, a, input, [role="menuitem"], [role="menu"]') !== null;

export interface RowProps {
  row: LibraryRow;
  machine: MachineRef;
  stop: boolean; // the list's one tab stop
  menuOpen: boolean;
  onMenuOpen(open: boolean): void;
  onFocus(): void; // the row itself took the keyboard
  onFocusWithin(within: boolean): void; // the keyboard entered the row (itself or a control of its), or left it
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}

const sessionName = (session: LibrarySession) => session.title.trim() || ROW_COPY.untitledSession;

// The facts the pointer and the keyboard reach (board ticket 815): a session chip's roles and age, the sessions past
// the +N, the name a receipt's delivery arrived as and the pin's word are tips, each owner in the row's Tab order.
const WORD_OWNER = 'rounded-sm outline-accent focus-visible:outline-2';

function SessionChip({ session, now, tabIndex }: { session: LibrarySession; now: number; tabIndex: number }) {
  const roles = session.roles.map((role) => ROW_COPY.roles[role]).join(', ');
  const ago = formatAgo(Math.max(0, now - session.lastAt));
  return (
    <Tip content={ROW_COPY.sessionTitle(sessionName(session), roles, ago)} description={ROW_COPY.sessionFacts(roles, ago)}>
      <button
        type="button"
        tabIndex={tabIndex}
        onClick={() => useLayout.getState().openSession(session.appSessionId)}
        className={`${CHIP} outline-accent hover:border-border-strong hover:bg-bg-hover hover:text-fg focus-visible:outline-2`}
      >
        <span className="truncate">{sessionName(session)}</span>
      </button>
    </Tip>
  );
}

function Sessions({ sessions, now, tabIndex }: { sessions: LibrarySession[]; now: number; tabIndex: number }) {
  const rest = sessions.slice(SHOWN_SESSIONS);
  return (
    <span data-part="sessions" className="flex min-w-0 flex-wrap items-center gap-1 @2xl:flex-nowrap @2xl:justify-end">
      {sessions.slice(0, SHOWN_SESSIONS).map((session) => (
        <SessionChip key={session.appSessionId} session={session} now={now} tabIndex={tabIndex} />
      ))}
      {rest.length > 0 && (
        <Tip
          content={
            <>
              {rest.map((session) => (
                <span key={session.appSessionId} className="block">
                  {sessionName(session)}
                </span>
              ))}
            </>
          }
          description={ROW_COPY.moreNames(rest.map(sessionName))}
        >
          <span tabIndex={tabIndex} className={`shrink-0 px-1 text-ui-sm text-fg-muted tabular-nums ${WORD_OWNER}`}>
            {ROW_COPY.more(rest.length)}
          </span>
        </Tip>
      )}
    </span>
  );
}

const Dot = () => (
  <span aria-hidden className="text-fg-faint">
    ·
  </span>
);

// P4-B5: the row's receipt of the latest Send to (main's, this main's life): "Sent to Notion · 2 minutes ago", opening
// the delivery where the service named one.
function Receipt({ artifactId, machine, now, tabIndex }: { artifactId: string; machine: MachineRef; now: number; tabIndex: number }) {
  const receipt = useDelivery((s) => latestReceipt(s, artifactId, machine === ipc.localMachine ? null : machine));
  if (!receipt) return null;
  const words = `${SEND_TO_COPY.actionSent(receipt.target)} · ${formatAgo(Math.max(0, now - receipt.at))}`;
  return (
    <>
      <Dot />
      <Tip content={receipt.name} description={receipt.name}>
        {receipt.url ? (
          <button type="button" data-part="receipt" tabIndex={tabIndex} onClick={() => void ipc.invoke('layout.openExternal', { url: receipt.url! })} className="shrink-0 truncate text-ui-sm text-fg-muted underline-offset-2 outline-accent hover:text-fg hover:underline focus-visible:outline-2">
            {words}
          </button>
        ) : (
          <span data-part="receipt" tabIndex={receipt.name ? tabIndex : undefined} className={`shrink-0 truncate ${WORD_OWNER}`}>
            {words}
          </span>
        )}
      </Tip>
    </>
  );
}

export function Row({ row, machine, stop, menuOpen, onMenuOpen, onFocus, onFocusWithin, onKeyDown }: RowProps) {
  const now = useNow();
  const openArtifact = useOpenArtifact();
  const showSpace = useShowSpace();
  const owns = useOwnsSpaces(machine);
  const setLibraryView = useSetLibraryView();
  const by = actorDisplay(row.lastEditor, row.lastEditorTitle).name;
  const tabIndex = stop ? 0 : -1; // the row's own controls are reachable by Tab from the list's stop row only
  return (
    <RowContextMenu row={row} machine={machine}>
      <article
        aria-label={row.title}
        tabIndex={tabIndex}
        data-artifact-row={row.id}
        data-kind={row.kind}
        onFocus={(event) => {
          onFocusWithin(true);
          if (event.target === event.currentTarget) onFocus();
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusWithin(false);
        }}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          if (onControl(event)) return;
          openArtifact(row.id, machine);
        }}
        className="group grid cursor-default grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md px-2 py-2 outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 @2xl:grid-cols-[2rem_minmax(0,1fr)_auto_auto]"
      >
        <span aria-hidden className="row-span-2 flex size-8 items-center justify-center self-start rounded-md border border-border bg-bg-raised text-fg-muted">
          <KindIcon kind={row.kind} />
        </span>
        <span className="col-start-2 flex min-w-0 items-center gap-1.5">
          <span data-part="title" className="truncate text-ui font-medium text-fg">
            {row.title}
          </span>
          {row.pinned && (
            <Tip content={ROW_COPY.pinned}>
              <span role="img" aria-label={ROW_COPY.pinned} tabIndex={tabIndex} className={`shrink-0 text-fg-faint ${WORD_OWNER}`}>
                <PinIcon className="size-3.5" />
              </span>
            </Tip>
          )}
        </span>
        <span data-part="facts" className="col-start-2 row-start-2 flex min-w-0 items-center gap-1.5 text-ui-sm text-fg-muted">
          <span className="shrink-0">{KIND_LABELS[row.kind]}</span>
          {!owns ? null : row.space ? (
            <>
              <Dot />
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={() => showSpace(row.space!.id)}
                className="inline-flex h-5 max-w-36 shrink-0 items-center rounded-sm bg-bg-active px-1.5 text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2"
              >
                <span className="truncate">{row.space.name}</span>
              </button>
            </>
          ) : (
            <>
              <Dot />
              <button type="button" tabIndex={tabIndex} onClick={() => setLibraryView({ view: 'general', spaceId: null })} className="rounded-sm px-1 text-ui-sm outline-accent hover:text-fg focus-visible:outline-2">General</button>
            </>
          )}
          {row.project && (
            <>
              <Dot />
              <span className="max-w-40 shrink-0 truncate">{row.project.name}</span>
            </>
          )}
          <Dot />
          {row.builtIn && <span className="shrink-0">Built in</span>}
          {row.builtIn && !row.seedOnly && <Dot />}
          {!row.seedOnly && <span className="truncate">{ROW_COPY.edited(formatAgo(Math.max(0, now - row.lastEditedAt)), by)}</span>}
          <Receipt artifactId={row.id} machine={machine} now={now} tabIndex={tabIndex} />
        </span>
        {row.snippet && (
          <span data-part="snippet" className="col-start-2 row-start-3 truncate text-ui-sm text-fg-faint">
            {row.snippet}
          </span>
        )}
        {row.sessions.length > 0 && (
          <span className="col-start-2 min-w-0 pt-1 @2xl:col-start-3 @2xl:row-span-2 @2xl:row-start-1 @2xl:pt-0">
            <Sessions sessions={row.sessions} now={now} tabIndex={tabIndex} />
          </span>
        )}
        <span className="col-start-3 row-span-2 row-start-1 flex self-center @2xl:col-start-4">
          <RowMenu row={row} machine={machine} open={menuOpen} onOpenChange={onMenuOpen} tabIndex={tabIndex} />
        </span>
      </article>
    </RowContextMenu>
  );
}
