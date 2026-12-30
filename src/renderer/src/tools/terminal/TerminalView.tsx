// The Terminal tool's render (C9 Residue *Persistence*, *Lifecycle and close*, *Copy, paste and links*): it lends the
// registry a box to mount the terminal's container into while the tab is shown and gives it back when it is not, so
// the emulator is never re-created; above the terminal it shows the bars of the lifecycle (exited, lost), the
// lossy-reconnect notice, the worktree warning and the busy-close confirmation, and over it a note while the shell
// starts. With no terminal yet, or one that could not be opened, the tab is filled by the state that says why (the right
// sidebar's five states), never a bar over an empty surface. Tokens only. P5 O7 M3: a terminal of another machine's session reads its readiness from that machine
// and names it where its shell was lost.
import { Fragment, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { workingFolder } from '@shared/sessions/working-folder';
import { ipc } from '../../ipc/client';
import { placeKey, usePlace } from '../../ipc/place';
import { useUnstartedFolder } from '../../panel/unstarted-folder';
import { useSessionStanding } from '../../panel/session-standing';
import type { PanelToolContext } from '../../panel/tool';
import { useMachines } from '../../stores/machines';
import { machineName } from '../../stores/org-projects';
import { useTerminals } from '../../stores/terminals';
import { terminals, type TerminalInfo } from '../../terminal/registry';
import { Standing, type StandingState } from '../../ui/standing';
import { ATTACH, TERMINAL } from './copy';
import { GONE, useGone } from '../../sessions/gone-folder';
import { GoneNotice, OfferButton } from '../../sessions/GoneFolder';
import { useOffersBeside } from '../../sessions/offered-beside';
import { useNoTerminal } from './before-chat';
import { KeysAway } from './KeysAway';
import { ensureTerminal, hostReadyOf, lookAgain, startIn, takeFocusRequest, type TerminalTabState } from './index';

const bar = 'flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-bg-raised px-2 py-1 text-ui-sm';
const barButton = 'rounded-sm border border-border px-2 py-0.5 text-fg hover:bg-bg-hover disabled:text-fg-faint disabled:hover:bg-transparent';

// The name of another machine a terminal runs on; null for this machine's.
function useRemoteMachineName(machine: MachineRef | null): string | null {
  const local = ipc.localMachine;
  return useMachines((s) => (machine === null || machine === local ? null : machineName(s.machines, machine, local)));
}

// A terminal that never ran: its shell or its renderer could not start. An ended shell keeps its exit, a running one whose
// renderer failed keeps its pty.
const neverRan = (info: TerminalInfo | null): info is TerminalInfo & { error: string } => info !== null && info.status === 'exited' && info.error !== null && info.ptyId === null;

/** Whether another machine can be asked now; this Mac's own shell waits for nothing. */
const machineUp = (machines: ReadonlyMap<MachineRef, { state: string }>, machine: MachineRef): boolean => machines.get(machine)?.state === 'up';

const respawn = (id: TerminalInfo['id']) => void terminals.respawn(id).catch(() => {} /* the reason is in info.error, which the tab shows */);

export function TerminalView({ state, ctx }: { state: TerminalTabState; ctx: PanelToolContext }) {
  const confirm = useStore(state.ui);
  const id = confirm.terminalId;
  const info = useTerminals((s) => s.terminals.find((terminal) => terminal.id === id)) ?? null;
  const hostReady = useTerminals((s) => info !== null && hostReadyOf(s.hosts, info.machine));
  const remoteName = useRemoteMachineName(info?.machine ?? null);
  const lostOn = useRemoteMachineName(confirm.lostOn ?? info?.machine ?? null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const machines = useMachines((s) => s.machines);
  const [lift, setLift] = useState(0);
  const { setTitle, visible, focusRequest, appSessionId, session } = ctx;
  const title = info?.title ?? null;
  const standing = useSessionStanding(appSessionId, session, TERMINAL.standing);
  const place = usePlace(appSessionId);
  const before = useNoTerminal(appSessionId, place); // RW9 F5: null for a session's
  // What fills the tab while it has no terminal: why none can start, else that it is on its way. A tab told which folder
  // to start in needs no record of its session.
  const { cwd } = state.params;
  const unmade = useUnstartedFolder(appSessionId); // RW9 F8: this Mac's, before the chat
  const placed = unmade !== null || (cwd !== undefined && cwd !== '' && (state.owner ?? appSessionId) !== null);
  const lostTouch = state.params.there?.machine ?? place.machine;
  const pending: StandingState | null = id
    ? null
    : confirm.unreached
      ? { kind: 'failed', title: TERMINAL.unreached(machineName(machines, lostTouch, ipc.localMachine)), reason: TERMINAL.unreachedWhy, retry: () => lookAgain(state, { appSessionId, session }) }
    : confirm.adopting
      ? { kind: 'reading', what: TERMINAL.reconnecting }
      : ((place.at !== 'session' ? before : placed ? null : standing) ?? { kind: 'reading', what: TERMINAL.opening });

  const said = id ? (neverRan(info) ? before : null) : pending;
  useOffersBeside(appSessionId ?? ('' as AppSessionId), visible && said !== null && 'act' in said && said.act !== undefined); // RW9 F2: the line under the chat's heading leaves the press to this

  // A tab restored with no session starts its terminal in the first session shown, and one of a chat set to another
  // machine once there is a folder to start in there, or on this Mac once one is chosen.
  useEffect(() => {
    if (!id) ensureTerminal(state, { appSessionId, session });
  }, [id, state, appSessionId, session, before, unmade]);

  // RW9 F5: what kept a shell from starting on another machine is over: the machine is back, or the chat's folder there was
  // opened again. A tab whose shell never ran, or that couldn't be looked for, tries again by itself, once for each.
  const chances = `${placeKey(place)}\n${machineUp(machines, info?.machine ?? lostTouch)}\n${before === null}`; // the same folder, back at its place, is the same place
  const tried = useRef(chances);
  useEffect(() => {
    if (tried.current === chances) return;
    tried.current = chances;
    if (!machineUp(machines, info?.machine ?? lostTouch)) return;
    if (neverRan(info) && info.machine !== ipc.localMachine) void (before === null && respawn(info.id));
    else if (id === null) lookAgain(state, { appSessionId, session });
  });

  // Whether the focus effect below focused the terminal since the mount effect last ran. StrictMode's simulated remount
  // (dev builds) unmounts the container right after that focus, dropping it, and the request is already used up; the
  // mount that follows carries it over. Any later run of the mount effect clears it.
  const acted = useRef(false);

  // Mounting never takes focus of its own accord (a restored or session-switched tab must not steal it from the
  // composer); the host asks for focus through `focusRequest`.
  useEffect(() => {
    const refocus = acted.current;
    acted.current = false;
    if (!id || !visible) return;
    terminals.mount(id, surfaceRef.current!, { focus: refocus });
    return () => terminals.unmount(id);
  }, [id, visible]);

  // A request is honoured once, when it is new: one made while the tab had no terminal (a deferred tab) is used up
  // then, so the terminal starting later does not replay it, and a remount under the same counter takes no focus.
  useEffect(() => {
    if (!takeFocusRequest(state, focusRequest) || !id) return;
    terminals.focus(id);
    acted.current = true;
  }, [id, focusRequest, state]);

  useEffect(() => setTitle(title), [setTitle, title]);

  const shownDirectory = ctx.session ? workingFolder(ctx.session).path : null; // where the session works (the worktree warning compares against it)
  const gone = useGone(ctx.session);
  // A shell can outlive both a change of machine and the chat becoming a session. Its path
  // may even be spelled exactly the same on the other machine.
  const elsewhere = info !== null && !neverRan(info) && info.machine !== place.machine;
  const directory = place.at === 'folder' ? place.folder.path : (unmade ?? (gone === null ? shownDirectory : null));
  const moved = info !== null && !neverRan(info) && (elsewhere || (directory !== null && info.cwd !== directory));
  const destination = place.at === 'session' ? machineName(machines, place.machine, ipc.localMachine) : place.name;

  const openContextMenu = (ev: ReactMouseEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const box = ev.currentTarget.getBoundingClientRect();
    setMenu({ x: ev.clientX - box.left, y: ev.clientY - box.top });
  };

  if (!id && appSessionId !== null && gone !== null) {
    const { offer } = gone;
    return (
      <div data-tool="terminal" className="h-full">
        <GoneNotice appSessionId={appSessionId} gone={gone} button={offer?.here ? (
          <button type="button" className={barButton} onClick={() => startIn(state, offer.path, { appSessionId, session })}>{GONE.terminal(offer)}</button>
        ) : <OfferButton appSessionId={appSessionId} gone={gone} />} />
      </div>
    );
  }

  return (
    <div data-tool="terminal" data-terminal={id} className="flex h-full min-h-0 flex-col">
      {confirm.confirmClose ? (
        <div role="alert" aria-label="close confirmation" className={bar}>
          <span className="text-fg">
            {confirm.process ? (
              <>
                A command is running: <code className="font-mono">{confirm.process}</code>. Close anyway?
              </>
            ) : (
              'The terminal service did not say what is running. Close anyway?'
            )}
          </span>
          <button
            type="button"
            className={barButton}
            onClick={() => {
              state.ui.setState({ confirmed: true, confirmClose: false });
              ctx.close();
            }}
          >
            Close
          </button>
          <button type="button" className={barButton} onClick={() => state.ui.setState({ confirmClose: false, process: null })}>
            Keep
          </button>
        </div>
      ) : null}
      {confirm.closeError ? (
        <div role="alert" aria-label="close failed" className={`${bar} text-danger`}>
          <span>Could not close: {confirm.closeError}</span>
          <button type="button" className={barButton} onClick={ctx.close}>
            Close
          </button>
        </div>
      ) : null}
      {confirm.lostAtQuit ? (
        // E10: the shell already respawned; the line only says what happened to the one before it
        <div role="status" aria-label={TERMINAL.lostAtQuitLabel} className={`${bar} text-fg-muted`}>
          <span className="min-w-0 flex-1">{lostOn === null ? (confirm.rested ? TERMINAL.lostWhileArchived : TERMINAL.lostAtQuit) : TERMINAL.lostOnMachine(lostOn)}</span>
          <button
            type="button"
            aria-label={TERMINAL.dismiss}
            onClick={() => state.ui.setState({ lostAtQuit: false })}
            className="shrink-0 rounded-sm px-1.5 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
      ) : null}
      {info && !neverRan(info) ? <StatusBar info={info} hostReady={hostReady} remoteName={remoteName} close={ctx.close} /> : null}
      {info?.reconnect === 'lossy' ? (
        <div role="status" aria-label="reconnect notice" className={`${bar} text-fg-muted`}>
          Reconnected; earlier output was not kept
        </div>
      ) : null}
      {moved ? (
        <div role="status" aria-label={place.at === 'session' && unmade === null ? 'worktree warning' : 'folder notice'} className={`${bar} text-fg`}>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {TERMINAL.stillIn} <code className="font-mono">{info.cwd}</code>
            {elsewhere ? ` ${TERMINAL.on(remoteName ?? TERMINAL.thisMac)}` : ''}
            {directory !== null ? (
              <>
                {place.at === 'session' && unmade === null ? '; the session now runs in' : TERMINAL.setTo} <code className="font-mono">{directory}</code>
                {elsewhere ? ` ${TERMINAL.on(destination)}` : ''}
              </>
            ) : null}.
          </span>
          {directory !== null ? (
            <button type="button" className={barButton} onClick={() => ctx.openTool('terminal', { appSessionId, ...(place.at === 'session' && { params: { cwd: directory } }) })}>
              {TERMINAL.newHere}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {pending === null ? (
          <div ref={surfaceRef} data-testid="terminal-surface" onContextMenu={openContextMenu} style={lift > 0 ? { transform: `translateY(-${lift}px)` } : undefined} className="absolute inset-0 isolate overflow-hidden bg-[var(--term-bg)] p-1" />
        ) : (
          <div data-terminal-pending="" className="h-full">
            <Standing state={pending} />
          </div>
        )}
        {neverRan(info) ? (
          // over the surface, which stays: the terminal mounts into it and Try again starts it there. The surface is
          // `isolate`, or the emulator's own layers would lie over this and take its presses.
          <div data-terminal-failed="" className="absolute inset-0 bg-bg">
            <Standing state={before ?? { kind: 'failed', title: TERMINAL.failed, reason: `${info.error.charAt(0).toUpperCase()}${info.error.slice(1)}`, retry: () => respawn(info.id) }} />
          </div>
        ) : null}
        {info?.status === 'running' && (info.keysAway !== null || info.inputRefusal !== null) ? <KeysAway info={info} name={remoteName ?? TERMINAL.thisMac} lift={setLift} /> : null}
        {info?.status === 'starting' ? (
          // Over the blank surface rather than a bar above it, so the terminal's size does not change when it goes. The
          // first terminal after launch spends about half a second here while the host captures the login-shell environment.
          <div role="status" className="pointer-events-none absolute left-2 top-1 text-ui-sm text-fg-muted">
            Starting shell…
          </div>
        ) : null}
        {menu ? <ContextMenu at={menu} state={state} dismiss={() => setMenu(null)} /> : null}
      </div>
    </div>
  );
}

function StatusBar({ info, hostReady, remoteName, close }: { info: TerminalInfo; hostReady: boolean; remoteName: string | null; close(): void }) {
  const dead = info.status === 'exited' || info.status === 'lost';
  if (!dead && !info.error) return null;
  let message: ReactNode;
  // P5 O7 M3: another machine's terminal is lost only to this app (its pty host never restarts under it here)
  if (info.status === 'lost') message = remoteName === null ? 'Terminal lost, the terminal service restarted' : TERMINAL.lostRemote(remoteName);
  else if (info.error) message = info.error.charAt(0).toUpperCase() + info.error.slice(1);
  else if (info.exit?.exitCode != null) message = `Process exited (code ${info.exit.exitCode})`;
  else if (info.exit?.signal != null) message = `Process exited (signal ${info.exit.signal})`;
  else message = 'Process exited';
  return (
    <div role="status" aria-label="terminal status" className={`${bar} ${info.status === 'lost' || info.error ? 'text-danger' : 'text-fg-muted'}`}>
      <span>{message}</span>
      {dead ? (
        <button
          type="button"
          className={barButton}
          disabled={!hostReady}
          onClick={() => respawn(info.id)}
        >
          New terminal
        </button>
      ) : null}
      <button type="button" className={barButton} onClick={close}>
        Close
      </button>
    </div>
  );
}

function ContextMenu({ at, state, dismiss }: { at: { x: number; y: number }; state: TerminalTabState; dismiss(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = state.terminalId ? terminals.get(state.terminalId) : undefined;
  const renderer = handle?.renderer || null;

  useEffect(() => {
    const outside = (ev: Event) => {
      if (!ref.current?.contains(ev.target as Node)) dismiss();
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      dismiss();
    };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('mousedown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [dismiss]);

  // UX wave U6b-5a (Interfaces §C): the attach last, after a separator, so the four a hand already knows keep their places
  const items: { label: string; enabled: boolean; run(): void; separated?: true }[] = [
    { label: 'Copy', enabled: !!renderer?.hasSelection(), run: () => void navigator.clipboard.writeText(renderer!.getSelection()) },
    { label: 'Paste', enabled: !!renderer, run: () => void navigator.clipboard.readText().then((text) => renderer!.paste(text)) },
    { label: 'Select all', enabled: !!renderer, run: () => renderer!.selectAll() },
    { label: 'Clear', enabled: !!renderer, run: () => terminals.clear(state.terminalId!) },
    // the attach's module is loaded at the press, so the terminal's view imports nothing of the composer's hand-over (a
    // static import, joined to this module's cycle with `./index`, left a transcript row's imports unset under vitest);
    // the selection and the session are read at the press, so what the module receives is what the press saw
    { label: ATTACH.menuItem, enabled: !!renderer?.hasSelection(), run: () => attachAtPress(handle!.info.appSessionId, renderer!.getSelection()), separated: true },
  ];
  return (
    <div
      ref={ref}
      role="menu"
      data-state="open"
      aria-label="terminal"
      style={{ left: at.x, top: at.y }}
      className="absolute z-10 flex min-w-32 flex-col rounded-md border border-border bg-bg-overlay py-1 text-ui-sm"
    >
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separated ? <div role="separator" className="my-1 border-t border-border" /> : null}
          <button
            type="button"
            role="menuitem"
            disabled={!item.enabled}
            onClick={() => {
              item.run();
              dismiss();
            }}
            className="px-3 py-1 text-left text-fg hover:bg-bg-hover disabled:text-fg-faint disabled:hover:bg-transparent"
          >
            {item.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}

function attachAtPress(appSessionId: AppSessionId, text: string): void {
  void import('./attach').then(({ attachText }) => attachText(appSessionId, text));
}

export { TerminalIcon } from '../../ui/workspace-icons';
