// Overview is a live projection, not a queue of commands. A selected session and its exact request are
// captured together on inspection. Neither a reorder nor another request arriving can advance the target.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { useShallow } from 'zustand/react/shallow';
import type { AppSessionId } from '@shared/graph/ids';
import { NEW_CHAT, newChat, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { ipc } from '../ipc/client';
import { selectNeedsYou, selectPendingOf, useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useLayout } from '../stores/layout';
import { selectProjectOrder, useSessions } from '../stores/sessions';
import { selectSheetsHeld, useSheets } from '../stores/sheet'; // the question sheet's C3
import { openListed } from '../sessions/remote-openers'; // P5 O7 M6
import { CardGroup } from './CardGroup';
import { overviewGroups, type CardGroup as Group } from './derive';
import { isWorking } from '../sessions/listed-state';
import { SessionCard, requestFor } from './SessionCard';

type PaneIndex = 0 | 1;
const filters = ['All', 'Needs you', 'Working', 'Unread'] as const;
type Filter = typeof filters[number];

function matching(groups: Group[], matches: (id: AppSessionId) => boolean): Group[] {
  return groups.map((group) => ({ ...group, sessions: group.sessions.filter(matches) })).filter((group) => group.sessions.length);
}

function inspect(id: AppSessionId | undefined) {
  if (!id) return null;
  const item = requestFor(selectPendingOf(useAttention.getState(), id));
  return { id, itemId: item?.id ?? null, requestId: item?.request.requestId ?? null };
}

// P5 O7 M6: Enter goes to a card's session, another machine's listed one through its lane's opener; `here` (⌘-click, ⌘Enter)
// opens it as a tab of the space shown. The session shown already is only what the Overview then uncovers.
function openCard(appSessionId: AppSessionId, here: boolean, uncover: () => void): void {
  const { shown, main } = useLayout.getState();
  if (!openListed(appSessionId, { here })) useLayout.getState().openSession(appSessionId, { here });
  if (useLayout.getState().shown === shown && useLayout.getState().main === main) uncover();
}

const NEXT = new Set(['ArrowDown', 'ArrowRight']);
const PREVIOUS = new Set(['ArrowUp', 'ArrowLeft']);

export function Overview({ paneIndex, onSessionCreated, onUncover = () => {} }: { paneIndex: PaneIndex; onSessionCreated?: () => void; onUncover?: () => void }) {
  const sessions = useSessions(
    useShallow((s) => ({ loaded: s.loaded, records: s.records, recordsVersion: s.recordsVersion, listed: s.listed, digests: s.digests, projects: selectProjectOrder(s), indexing: s.indexing })),
  );
  const attention = useAttention(useShallow((a) => ({ loaded: a.loaded, bySession: a.bySession, version: a.version, greyed: a.greyed, answerable: a.answerable })));
  const rows = selectNeedsYou(attention, sessions);
  const machines = useMachines((s) => s.machines);
  const sheets = useSheets(useShallow((s) => ({ summaries: s.summaries, memories: s.memories })));
  const held = useMemo(() => selectSheetsHeld(sheets), [sheets]);
  const local = ipc.localMachine;
  const groups = overviewGroups({
    records: sessions.records, digests: sessions.digests, projects: sessions.projects, rows, local, machineName: (m) => machineName(machines, m, local), listed: sessions.listed,
    held: (appSessionId) => held.has(appSessionId),
  });
  // A peer settling a request can remove either the row or a control in its detail without
  // a focus transfer. Return to the panel's neutral ArrowDown stop, never to a successor.
  const focusOwner = useRef<{ target: HTMLElement; panel: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const owner = focusOwner.current;
    if (!owner || owner.target.isConnected) return;
    focusOwner.current = null;
    if (document.activeElement === document.body) owner.panel.focus({ preventScroll: true });
  });
  if (!sessions.loaded || !attention.loaded) return null;
  if (groups.length === 0) return <EmptyBoard indexing={sessions.indexing} onSessionCreated={onSessionCreated} />;

  const scopes = {
    All: groups,
    'Needs you': groups.filter((group) => group.id === 'needs-you'),
    Working: matching(groups, (id) => isWorking(sessions.digests.get(id), sessions.listed.get(id))),
    Unread: matching(groups, (id) => sessions.records.get(id)?.unread === true),
  };
  return (
    <div
      className="@container/overview flex h-full flex-col"
      onFocusCapture={(event) => {
        const panel = event.currentTarget.closest<HTMLElement>('[data-overview-panel]');
        if (panel) focusOwner.current = { target: event.target, panel };
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget) focusOwner.current = null;
      }}
    >
      {sessions.indexing && <IndexingNote indexing={sessions.indexing} className="px-4 pt-2" />}
      <Board scopes={scopes} paneIndex={paneIndex} held={held} onUncover={onUncover} />
    </div>
  );
}

function Board({ scopes, paneIndex, held, onUncover }: { scopes: Record<Filter, Group[]>; paneIndex: PaneIndex; held: Set<AppSessionId>; onUncover(): void }) {
  const board = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<Filter>('All');
  const [target, setTarget] = useState(() => inspect(scopes.All[0].sessions[0]));
  const groups = scopes[filter];
  const order = groups.flatMap((group) => group.sessions);
  const selected = target && order.includes(target.id) ? target.id : null;
  const stop = selected ?? order[0] ?? null;
  // A sheet receipt stays where it was sent, including when the session no longer matches Needs you.
  const showDetail = target && (selected !== null || held.has(target.id)) ? target : null;

  function changeFilter(next: Filter) {
    if (next === filter) return;
    setFilter(next);
    if (!target || !scopes[next].some((group) => group.sessions.includes(target.id))) setTarget(inspect(scopes[next][0]?.sessions[0]));
    if (board.current) board.current.scrollTop = 0;
  }

  function select(id: AppSessionId, here: boolean) {
    if (here) openCard(id, true, onUncover);
    else setTarget(inspect(id));
  }

  function onKeyDown(id: AppSessionId, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const at = order.indexOf(id);
    let index: number;
    if (NEXT.has(event.key)) index = Math.min(at + 1, order.length - 1);
    else if (PREVIOUS.has(event.key)) index = Math.max(at - 1, 0);
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = order.length - 1;
    else if (event.key === 'Enter') {
      event.preventDefault();
      openCard(id, event.metaKey, onUncover);
      return;
    } else return;
    event.preventDefault();
    const next = order[index];
    if (next !== id || id !== selected) setTarget(inspect(next));
    board.current?.querySelector<HTMLElement>(`[data-overview-row="${CSS.escape(next)}"]`)?.focus();
  }

  return (
    <>
      <div role="group" aria-label="Filter sessions" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2 py-1.5 @[640px]/overview:px-3">
        {filters.map((name) => {
          const total = scopes[name].reduce((n, group) => n + group.sessions.length, 0);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={filter === name}
              aria-label={`${name}, ${total} ${total === 1 ? 'session' : 'sessions'}`}
              onClick={() => changeFilter(name)}
              className="flex h-7.5 shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-ui-sm font-medium whitespace-nowrap text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active aria-pressed:text-fg @[400px]/overview:px-3"
            >
              {name}<span className="hidden text-fg-muted tabular-nums @[360px]/overview:inline">{total}</span>
            </button>
          );
        })}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,36%)_minmax(0,1fr)] @[640px]/overview:grid-cols-[minmax(240px,36%)_minmax(0,1fr)] @[640px]/overview:grid-rows-1">
        <div ref={board} role="list" aria-label="Overview" className="min-h-0 overflow-auto overscroll-contain border-b border-border bg-rail p-2 @[640px]/overview:border-r @[640px]/overview:border-b-0">
          {groups.map((group) => (
            <CardGroup key={group.id} group={group} selected={selected} stop={stop} onSelect={select} onKeyDown={onKeyDown} />
          ))}
          {groups.length === 0 && <p className="m-0 p-2 text-ui-sm text-fg-muted">No sessions in this view</p>}
        </div>
        {showDetail ? (
          <SessionCard key={showDetail.id} target={showDetail} paneIndex={paneIndex} onOpen={(here) => openCard(showDetail.id, here, onUncover)} />
        ) : (
          <div className="flex items-center justify-center overflow-auto p-4 text-ui text-fg-muted">
            {groups.length === 0 ? <button type="button" className="rounded-sm px-2 py-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2" onClick={() => changeFilter('All')}>Show all sessions</button> : 'Select a session to inspect it'}
          </div>
        )}
      </div>
    </>
  );
}

const count = new Intl.NumberFormat('en-US');

function IndexingNote({ indexing, className = '' }: { indexing: { scanned: number; total: number }; className?: string }) {
  return (
    <p role="status" className={`m-0 text-ui-sm text-fg-muted ${className}`}>
      Indexing sessions · {count.format(indexing.scanned)} of {count.format(indexing.total)}
    </p>
  );
}

function EmptyBoard({ indexing, onSessionCreated }: { indexing: { scanned: number; total: number } | null; onSessionCreated?: () => void }) {
  const canCreate = useSessionCreatorRegistered();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-ui text-fg-muted">
      {indexing ? <IndexingNote indexing={indexing} /> : <p className="m-0">Nothing live or unread</p>}
      {/* board ticket 815: greyed, it keeps Tab and says why */}
      <UnavailableButton reason={canCreate ? null : 'Not available here'}>
        <button
          type="button"
          onClick={async () => {
            if ((await newChat()) !== null) onSessionCreated?.();
          }}
          className={`rounded-sm border border-border-strong px-2.5 py-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 ${UNAVAILABLE_LOOK}`}
        >
          {NEW_CHAT}
        </button>
      </UnavailableButton>
    </div>
  );
}
