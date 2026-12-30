// P5 O17 M10 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M10's Decisions; the Decision Log's "the remote
// Browser view's shape"): the agent's tabs on another machine's session in the Browser tool, as a live picture. One tab
// strip keeps the person's own tabs on this Mac (O7 M3's forwarded tabs) and, after them, a group labelled "Agent on
// <machine>" (`AgentGroup`), as the local panel sets the agent's tabs beside the person's; picking an agent tab shows its
// screencast in place of the pane (`RemoteCanvas`), under a row of its own (`RemoteNav`): the page's address as text,
// who has it, and Take control or Give back. Nothing that needs a local preload (find, comments, import, profiles) is
// offered on a screencast tab.
//
// - States are honest and worded by main's view kind (copy.ts's `remote`): connecting, no agent tabs, the machine's
//   reason when it says the browser is unavailable, connection lost, an older MAWS there, a view that ended (with
//   Reconnect). A picture that is not live is dimmed under what is wrong, never presented as live.
// - The canvas has a labelled focus target (a visually hidden text area, so an IME composes into it), which says whether
//   the page is view only or under the person's control; the frame is fitted with letterboxing and pointer points are
//   mapped through the image (./input.ts), a point in the letterbox refused. Escape gives the keyboard back to the
//   window; a Command chord, or a key an app binding took first, stays the app's; text goes once, as text, whether a key,
//   an IME's commit or what reached the target outside a composition (an IME's word space, the Character Viewer) brought
//   it. A cancelled pointer releases what it held. A paste past what §G's input queue carries is refused, with a notice.
// - In a narrow panel the image keeps the width and the agent's tabs collapse to a picker.
// - The word cut: while the link is made the group's label is dimmed beside a quiet spinner named "Connecting to
//   <machine>" (T491), the picture's waits are quiet spinners named by their words (T498), and no View only badge sits
//   beside Take control (T493).
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore, type ClipboardEvent, type CompositionEvent, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type { BrowserFrame, BrowserInventory, BrowserTabSummary } from '@shared/browser/screencast';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { RemoteViewState } from '@shared/ipc/schema/browser';
import { machineOf } from '@shared/machine/address';
import { silentWords } from '@shared/machine/condition';
import { useLinkWords, useSilentWords } from '../../../app/machine-mark';
import { ipc } from '../../../ipc/client';
import { useMachines } from '../../../stores/machines';
import { machineName } from '../../../stores/org-projects';
import { Tip } from '../../../ui/tip';
import { ActingDot, chipTip, moveAlongTabs, tabStop } from '../chrome/TabStrip';
import { BROWSER_COPY } from '../copy';
import { BrowserIcon, PersonIcon } from '../icons';
import { QuietSpinner } from '../../../ui/spinner';
import { RemoteBrowserClient, type RemoteBrowserState } from './client';
import { buttonOf, ClickCounter, fitImage, keyInputs, pointAt, pointerInput, pointerRelease, textInputs, wheelInput, type PointerButton } from './input';

const C = BROWSER_COPY.remote;

export interface RemoteBrowser {
  client: RemoteBrowserClient;
  state: RemoteBrowserState;
}

/** The session's remote view while `enabled` (the Browser tool shown, its panel open); null otherwise. */
export function useRemoteBrowser(appSessionId: AppSessionId, enabled: boolean, bridge: MawsBridge = ipc): RemoteBrowser | null {
  const client = useMemo(() => (enabled ? new RemoteBrowserClient(appSessionId, bridge) : null), [appSessionId, enabled, bridge]);
  useEffect(() => {
    if (!client) return;
    client.open();
    return () => client.close();
  }, [client]);
  const subscribe = useCallback((listener: () => void) => client?.subscribe(listener) ?? (() => {}), [client]);
  const state = useSyncExternalStore(subscribe, () => client?.getState() ?? null);
  return client && state ? { client, state } : null;
}

/** The machine's name as the roster gives it. */
export function useMachineName(appSessionId: AppSessionId): string {
  const machine = machineOf(appSessionId);
  return useMachines((s) => machineName(s.machines, machine, ipc.localMachine));
}

/** What the agent's browser reads when it has no tab to list; null while it lists tabs. `seen`: it was shown here before; `away`: what is said of the machine's link. */
function remoteStatus(view: RemoteViewState, inventory: BrowserInventory | null, machine: string, seen = false, away: string | null = null): string | null {
  switch (view.kind) {
    case 'live':
      return inventory !== null && inventory.state === 'ready' && inventory.tabs.length > 0 ? null : C.noTabs;
    case 'connecting':
      return C.connecting(machine);
    case 'lost':
      return C.lost;
    case 'unavailable':
      return C.unavailable(inventory?.reason ?? null);
    case 'unsupported':
      return C.unsupported(machine);
    case 'ended':
      return view.end === 'removed' ? C.ended.removed : view.end === 'class' ? C.ended.class : view.end === 'closed' ? C.ended.closed(machine) : view.end === 'no-link' ? (away ?? silentWords(machine)) : view.end === 'window' ? C.ended.window : seen ? C.ended.failed(machine) : C.ended.notShown(machine);
  }
}

// a word of the machine's or the link's (RL2's hyphenated words, an act's state), as against main's own sentence
const WORD = /^[a-z]+(?:-[a-z]+)*$/;

/** Why control was not taken: a machine's word named (never shown as it came), main's own sentence as main says it. */
export function controlRefusedWords(reason: string, machine: string, silent = silentWords(machine)): string {
  const R = C.controlRefused;
  switch (reason) {
    case '':
      return R.plain;
    case 'control-busy':
      return R.busy;
    case 'grade':
    case 'ungraded':
    case 'no-rule':
    case 'class':
    case 'removed':
      return R.noRight(machine);
    case 'read-only':
      return R.viewOnly(machine);
    case 'unknown':
    case 'tab-closed':
    case 'view-gone':
    case 'no-target':
      return R.tabGone;
    case 'engine-changed':
    case 'stale':
      return R.changed;
    case 'step-up-cancelled':
      return R.cancelled;
    case 'expired':
      return R.expired;
    case 'not-offered':
      return R.notOffered(machine);
    case 'offline':
    case 'unreachable':
    case 'carrier':
    case 'closed':
    case 'not sent': // main's word for an act the machine never received
      return R.unreachable(silent);
  }
  return WORD.test(reason) ? R.unavailable(machine) : R.said(reason);
}

const listedTabs = (state: RemoteBrowserState): BrowserTabSummary[] => (state.view.kind === 'live' && state.inventory?.state === 'ready' ? state.inventory.tabs : []);
const shownTab = (state: RemoteBrowserState): BrowserTabSummary | null => listedTabs(state).find((tab) => tab.tabId === state.shown?.tabId) ?? null;
const titleOf = (tab: BrowserTabSummary) => tab.title || tab.url || BROWSER_COPY.newTab;

// ---- the strip's group ----------------------------------------------------------------------------------------------

export function AgentGroup({ remote, machine, onShow }: { remote: RemoteBrowser; machine: string; onShow(tabId: string): void }) {
  const { state, client } = remote;
  const tabs = listedTabs(state);
  const shownId = state.showing ? (state.shown?.tabId ?? null) : null;
  const stop = tabStop(tabs.map((tab) => tab.tabId), shownId);
  const away = useLinkWords(machineOf(client.appSessionId), machine);
  const status = remoteStatus(state.view, state.inventory, machine, state.seen, away);
  const label = C.group(machine);
  const connecting = state.view.kind === 'connecting';
  return (
    <div role="group" aria-label={label} data-browser-agent-group="" className="flex min-w-0 shrink items-center gap-0.5 border-l border-border pl-1">
      <span data-browser-agent-label="" className={`flex shrink-0 items-center gap-1.5 px-1 text-ui-sm font-medium ${connecting ? 'text-fg-faint' : 'text-fg-muted'}`}>
        {label}
        {connecting && <QuietSpinner label={C.connecting(machine)} />}
      </span>
      {connecting ? null : status !== null ? (
        <span role="status" data-browser-agent-status={state.view.kind} className="flex min-w-0 items-center gap-1 text-ui-sm text-fg-faint">
          <span className="min-w-0 truncate" title={status}>
            {status}
          </span>
          {state.view.kind === 'ended' && (
            <button type="button" onClick={() => client.reopen()} className="h-5 shrink-0 rounded-sm border border-border px-1.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
              {C.reconnect}
            </button>
          )}
        </span>
      ) : (
        <>
          <div role="tablist" aria-label={label} onKeyDown={moveAlongTabs} className="hidden min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] @[26rem]:flex">
            {tabs.map((tab) => (
              <AgentChip key={tab.tabId} tab={tab} selected={tab.tabId === shownId} tabbable={tab.tabId === stop} onSelect={() => onShow(tab.tabId)} />
            ))}
          </div>
          <select
            aria-label={C.pick(machine)}
            data-browser-agent-picker=""
            value={shownId ?? ''}
            onChange={(event) => event.target.value !== '' && onShow(event.target.value)}
            className="h-6 max-w-40 min-w-0 rounded-sm border border-border bg-bg px-1 text-ui-sm text-fg outline-accent focus-visible:outline-2 @[26rem]:hidden"
          >
            {shownId === null && <option value="">{label}</option>}
            {tabs.map((tab) => (
              <option key={tab.tabId} value={tab.tabId}>
                {titleOf(tab)}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

function AgentChip({ tab, selected, tabbable, onSelect }: { tab: BrowserTabSummary; selected: boolean; tabbable: boolean; onSelect(): void }) {
  const title = titleOf(tab);
  const tone = selected ? 'bg-bg text-fg' : 'text-fg-muted hover:bg-bg-hover hover:text-fg';
  const tip = chipTip(title, tab.url, tab.control === 'agent' ? [{ fact: BROWSER_COPY.acting, named: true }] : []);
  return (
    <Tip content={tip.content} description={tip.description}>
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        tabIndex={tabbable ? 0 : -1}
        data-browser-agent-chip={tab.tabId}
        onClick={onSelect}
        className={`flex h-6 w-40 min-w-16 shrink items-center gap-1.5 rounded-sm px-2 text-ui-sm outline-accent focus-visible:outline-2 ${tone}`}
      >
        <BrowserIcon className="size-3.5" />
        {tab.control === 'agent' && <ActingDot />}
        <span className="min-w-0 truncate">{title}</span>
      </button>
    </Tip>
  );
}

// ---- the row under the strip ----------------------------------------------------------------------------------------

export function RemoteNav({ remote, machine }: { remote: RemoteBrowser; machine: string }) {
  const { state, client } = remote;
  const tab = shownTab(state);
  const held = state.control === 'held';
  const { notice: said } = state;
  const silent = useSilentWords(machineOf(client.appSessionId), machine);
  const notice = said === null ? null : said.kind === 'revoked' ? C.controlRevoked : said.kind === 'paste-too-long' ? C.pasteTooLong(said.kb) : controlRefusedWords(said.reason, machine, silent);
  return (
    <>
      <div data-browser-nav="remote" className="flex h-9 shrink-0 items-center gap-2 px-2">
        <span data-browser-remote-url="" className="min-w-0 flex-1 truncate text-ui text-fg-muted" title={tab?.url}>
          {tab?.url ?? ''}
        </span>
        {tab?.control === 'agent' && !held && (
          <span data-browser-control="agent" className="flex shrink-0 items-center gap-1.5 text-ui-sm text-fg-muted">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
            {BROWSER_COPY.control.agentBrowsing}
          </span>
        )}
        {held ? (
          <>
            <span role="status" data-remote-control-state="held" className="flex shrink-0 items-center gap-1.5 rounded-sm border-l-2 border-accent bg-accent-soft px-2 py-0.5 text-ui-sm font-medium text-fg">
              <PersonIcon className="size-3.5 shrink-0" />
              {C.youControl}
            </span>
            <button type="button" onClick={() => client.releaseControl()} className="h-6 shrink-0 rounded-sm border border-accent px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
              {C.giveBack}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={tab === null || state.control === 'taking'}
              onClick={() => void client.takeControl()}
              className="h-6 shrink-0 rounded-sm border border-border px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:opacity-50"
            >
              {state.control === 'taking' ? C.taking : C.takeControl}
            </button>
          </>
        )}
      </div>
      {notice !== null && (
        <p role="status" data-remote-control-notice="" className="m-0 flex shrink-0 items-center gap-2 border-t border-border px-3 py-1 text-ui-sm text-fg-muted">
          <span className="min-w-0 flex-1 truncate" title={notice}>
            {notice}
          </span>
          <button type="button" onClick={() => client.dismissNotice()} className="shrink-0 rounded-sm px-1 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
            {BROWSER_COPY.dismiss}
          </button>
        </p>
      )}
    </>
  );
}

// ---- the canvas -----------------------------------------------------------------------------------------------------

/** A frame's JPEG decoded and drawn on `canvas`, at its own pixels (the element fits it with letterboxing). */
export async function drawJpeg(canvas: HTMLCanvasElement, frame: BrowserFrame): Promise<void> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(frame.jpeg)], { type: 'image/jpeg' }));
  try {
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d context');
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
}

export interface RemoteCanvasProps {
  remote: RemoteBrowser;
  machine: string;
  draw?: (canvas: HTMLCanvasElement, frame: BrowserFrame) => Promise<void>; // tests stand in for the JPEG decoder
}

export function RemoteCanvas({ remote, machine, draw = drawJpeg }: RemoteCanvasProps) {
  const { state, client } = remote;
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef<HTMLTextAreaElement>(null);
  const pressed = useRef(new Set<PointerButton>());
  const typed = useRef<string | null>(null); // the text the last key press sent, which an input after it is not to send again
  const clicks = useMemo(() => new ClickCounter(), []);
  const held = state.control === 'held';
  const frame = state.frame;
  const tab = shownTab(state);

  useEffect(() => {
    client.setDrawer((next) => (canvas.current ? draw(canvas.current, next) : Promise.reject(new Error('no canvas'))));
    return () => client.setDrawer(null);
  }, [client, draw]);
  // a new tab starts on a blank picture, never the last tab's
  const tabId = state.shown?.tabId ?? null;
  useEffect(() => {
    const element = canvas.current;
    if (element && frame === null) element.getContext('2d')?.clearRect(0, 0, element.width, element.height);
  }, [tabId, frame]);
  // control given up: anything held down is let go on the page's side, and the keyboard returns to this window
  useEffect(() => {
    if (!held) pressed.current.clear();
  }, [held]);

  const pointOf = (event: { clientX: number; clientY: number }, clamp: boolean) => {
    const element = canvas.current;
    if (!element || !frame) return null;
    const box = element.getBoundingClientRect();
    const image = fitImage({ left: box.left, top: box.top, width: box.width, height: box.height }, frame);
    return image === null ? null : pointAt(image, frame.viewport, event.clientX, event.clientY, clamp);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault(); // the focus target keeps the keyboard
    target.current?.focus({ preventScroll: true });
    if (!held) return;
    const button = buttonOf(event.button);
    const at = pointOf(event, false);
    if (button === null || at === null) return; // in the letterbox, or a button §G does not carry
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pressed.current.add(button);
    const input = pointerInput('down', event, at, clicks.down(button, at));
    if (input) client.input(input);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!held) return;
    const at = pointOf(event, pressed.current.size > 0);
    const input = at && pointerInput('move', event, at, 0);
    if (input) client.input(input);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const button = buttonOf(event.button);
    if (!held || button === null || !pressed.current.delete(button)) return;
    const at = pointOf(event, true);
    const input = at && pointerInput('up', event, at, clicks.up(button));
    if (input) client.input(input);
  };
  // a cancelled pointer (its event names no button) releases every button it held
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    const buttons = [...pressed.current];
    pressed.current.clear();
    const at = held ? pointOf(event, true) : null;
    if (at) for (const button of buttons) client.input(pointerRelease(button, event, at, clicks.up(button)));
  };

  // the wheel's listener is not passive, so a scroll over a controlled page scrolls the page, not the panel
  const surface = useRef<HTMLDivElement>(null);
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (!held || !frame) return;
    const at = pointOf(event, false);
    if (at === null) return;
    event.preventDefault();
    client.input(wheelInput(event, at, frame.viewport));
  });
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const listener = (event: WheelEvent) => onWheel(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  const onKey = (type: 'down' | 'up', event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent;
    if (type === 'down') typed.current = null;
    if (native.defaultPrevented) return; // an app binding took it first (the keymap's dispatcher, in the capture phase)
    const inputs = keyInputs(type, { key: event.key, code: event.code, repeat: event.repeat, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, isComposing: native.isComposing, keyCode: native.keyCode });
    if (inputs === 'pass') return; // the app's shortcut
    if (inputs === 'release') {
      event.preventDefault();
      return event.currentTarget.blur();
    }
    if (!held) return;
    if (inputs.length === 0) return; // the IME composes: its commit is the text
    event.preventDefault();
    for (const input of inputs) {
      client.input(input);
      if (input.kind === 'text') typed.current = input.text;
    }
  };
  const onCompositionEnd = (event: CompositionEvent<HTMLTextAreaElement>) => {
    if (held) for (const input of textInputs(event.data ?? '')) client.input(input);
    event.currentTarget.value = '';
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!held) return;
    event.preventDefault();
    client.paste(event.clipboardData.getData('text/plain'));
  };
  // The target holds no text of its own. What reaches it outside a composition is sent as text (an IME's word space after
  // its commit, the Character Viewer's emoji), unless the key press before it sent it; a composition's own text is sent
  // at its end.
  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as InputEvent;
    if (native.isComposing) return;
    event.currentTarget.value = '';
    const byKey = typed.current;
    typed.current = null;
    if (!held || !native.data || native.inputType === 'insertCompositionText' || native.data === byKey) return;
    for (const input of textInputs(native.data)) client.input(input);
  };
  const onBlur = () => {
    if (held) client.input({ kind: 'blur' });
  };

  const away = useLinkWords(machineOf(client.appSessionId), machine);
  const status = remoteStatus(state.view, state.inventory, machine, state.seen, away);
  const stale = frame !== null && state.stream !== 'live';
  // the view's kind words what is wrong with the view; the stream's state only what is wrong with this tab's stream
  const overlay = status ?? (state.stream === 'stopped' ? C.stopped : state.stream === 'waiting' ? C.waiting : frame === null || state.stream === 'opening' ? C.loading : null);
  const waits = state.view.kind === 'connecting' || overlay === C.loading; // a wait: a spinner named by its words
  const retry = status === null && (state.stream === 'stopped' || state.stream === 'waiting');
  const label = `${tab ? C.page(titleOf(tab), machine) : C.group(machine)}. ${held ? C.youControlHint : C.viewOnlyHint}`;
  return (
    <div
      ref={surface}
      data-remote-browser=""
      data-remote-stream={state.stream}
      data-remote-seq={frame?.seq ?? 0}
      data-remote-control={state.control}
      data-remote-view={state.viewId ?? ''}
      data-remote-tab={state.shown?.tabId ?? ''}
      data-remote-epoch={state.shown?.epoch ?? ''}
      data-remote-viewport={frame ? `${frame.viewport.width}x${frame.viewport.height}` : ''}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(event) => held && event.preventDefault()}
      className={`relative h-full w-full touch-none overflow-hidden bg-bg-raised outline-accent has-[textarea:focus]:outline-2 has-[textarea:focus]:-outline-offset-2 ${held ? 'cursor-default' : 'cursor-not-allowed'}`}
    >
      <canvas ref={canvas} aria-hidden className={`absolute inset-0 size-full object-contain ${stale || status !== null ? 'opacity-40' : ''}`} />
      <textarea
        ref={target}
        aria-label={label}
        data-remote-focus=""
        rows={1}
        onKeyDown={(event) => onKey('down', event)}
        onKeyUp={(event) => onKey('up', event)}
        onCompositionEnd={onCompositionEnd}
        onPaste={onPaste}
        onBlur={onBlur}
        onInput={onInput}
        className="sr-only"
      />
      {overlay !== null && (
        <div role="status" data-remote-overlay="" className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
          {waits ? (
            <QuietSpinner label={overlay} className="size-4" />
          ) : (
            <span className="pointer-events-auto flex max-w-full flex-col items-center gap-2 rounded-md bg-bg/90 px-3 py-2 text-ui text-fg-muted">
              {overlay}
              {retry && (
                <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => client.retry()} className="h-6 rounded-sm border border-border px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
                  {C.retry}
                </button>
              )}
              {state.view.kind === 'ended' && (
                <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => client.reopen()} className="h-6 rounded-sm border border-border px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
                  {C.reconnect}
                </button>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
