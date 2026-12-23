// One selector for /model, /effort and /fast. Opening the model chip exposes the catalogue with the current
// choice in view and effort directly below. A pick collapses the list; effort and fast shortcuts go straight
// to that compact state. Never assume the first row is the active model when the engine hasn't told us.
import { CheckIcon, ChevronDownIcon } from '../ui/icons';
import { Mark } from '../ui/Mark';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatAgo } from '@shared/app/date-format';
import { useNow } from '../app/use-now';
import type { Effort } from '@shared/engine/launch-spec';
import { EffortSchema } from '@shared/engine/launch-spec';
import type { PermissionMode } from '@shared/graph/enums';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { useShownEffort } from '../composer/effective-effort';
import { intentBindings } from '../composer/frame/bindings';
import { aliasOf, bareModel, DEFAULT_ROW, EFFORT_WORDS, modelAsk, rowFor, titleOf } from '@shared/sessions/model-label';
import { useSetupIntent, type ModelListOrigin } from '../composer/setup-intent';
import { acquireSession, refusalWords } from '../sessions/acquire'; // P2-A
import { availabilityRefusal, useAvailability } from '../sessions/availability'; // P2-A
import { FRESHNESS, useObservedFacts } from '../sessions/observed'; // P2-A
import { NOT_YET } from '../composer/submit/submit-state'; // P2-A
import { routeOf, useModelCatalogue } from '../composer/list-models'; // P2-A
import { isStarting, listedModelsOf, rememberListedModels, setChipView, useComposerStore } from '../stores/composer';
import { digitOf } from '../statusline/ModeMenu'; // UX wave U4a M5: the menus' one digit rule
import { useSessions } from '../stores/sessions';
import { useRemoteUnavailable } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { readMachineModels, useLaneAContext, useLaneAReading, useLaneAState } from '../stores/lane-a'; // P5 O9 M5
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9 M5
import { rowRunning } from '../session/controls/lane-a';
import { tokens } from '../statusline/format';
import { useUsage } from '../stores/usage';
import { QuietSpinner } from '../ui/spinner';
import { Tip, UnavailableButton } from '../ui/tip';
import { FRAME, MODEL, SELECTOR } from './copy';
import {
  applyFlagSettings,
  effortLevelsOf,
  endModelStart,
  fastPending,
  fastView,
  heldModel,
  presentModels,
  rowNamed,
  rowOf,
  setEffort,
  setModel,
  showsGatewayNote,
  startModelRequest,
  useModelRequests,
  type ControlAnswer,
  type FastView,
  type ModelEntryView,
  type ModelRow,
} from './model';
import { useEngineRead } from './read';

type Name = 'model' | 'effort' | 'fast';
type View = 'effort' | 'model';

// What the selector reads and writes, from the live engine or the setup intent.
interface Binding {
  models: readonly ModelRow[];
  current: string | null; // the row the session asked for; null: its default
  shown: string | null; // the model id the session runs, or will start on (what the effort view names); null: not known
  pending: boolean; // a set_model accepted, not yet confirmed by an init frame
  effort: Effort | null; // the effort it runs at (or will start at)
  overridden: boolean; // an effort is set explicitly, so Reset has something to clear
  mode: PermissionMode | null;
  disabled: string | null;
  setModel(model: string | null): Promise<ControlAnswer>;
  setEffort(effort: Effort | null): Promise<ControlAnswer>;
  // UX wave U4a (decision 20): `offered`, the model has fast mode; `closed`, why the switch is not offered on this route
  fast: { view: FastView; pending: boolean; offered: boolean; closed: string | null; set(on: boolean): Promise<ControlAnswer> } | null;
  unstarted: boolean;
  modelListOrigin?: ModelListOrigin | null;
  loading?: boolean; // an unstarted session's catalogue not answered yet
  unavailable?: string | null; // why an unstarted session's list on another machine can't be read (in place of "No models")
  // an unstarted session on its default whose start model is not known for certain (the settings of the machine it
  // starts on not read, or another machine's): no row is checked, and any pick is written
  startUnknown?: boolean;
  observed?: { model: string; at: string } | null; // P2-A: a dormant session's model as the engine last reported it
  shownName?: string | null; // the running model's name where the list can't give it from `shown`
  autoUnreported?: boolean; // the list carries no auto-mode support for any row, so none is said to lack it
  note?: string; // P5 O9 M5: the model view's footnote, in place of "For this session only"
}

const ok: ControlAnswer = { ok: true };

function useLiveBinding(appSessionId: AppSessionId, models: readonly ModelRow[]): Binding | null {
  const status = useSessions((s) => s.engine.get(appSessionId) ?? null);
  const requests = useModelRequests();
  const effort = useShownEffort(appSessionId);
  const fastGreyed = useRemoteUnavailable(appSessionId, 'session.applyFlagSettings'); // P5 O7 M8: not on another machine yet
  return useMemo(() => {
    if (!status) return null;
    // P2-F S chip (review): the composer's model chip reads the same request and the same rule (`modelAsk`)
    const { asked, pending } = modelAsk(heldModel(requests, appSessionId, status), status.model, models);
    const row = rowOf(models, asked);
    const shownRow = pending ? (row ?? rowFor(models, DEFAULT_ROW)) : (rowOf(models, status.model.resolved) ?? row); // fast mode follows the model asked for
    return {
      models,
      current: asked === null ? null : (row?.value ?? asked),
      shown: pending ? (asked ?? DEFAULT_ROW) : (status.model.resolved ?? asked), // a model asked for and not confirmed yet is the one named, marked pending
      pending,
      effort,
      overridden: status.effort !== null,
      mode: status.permissionMode.effective,
      disabled: null, // P2-A: bound only over a ready process (a dormant one has its own binding)
      setModel: (model) => (model === asked || (model !== null && model === row?.value) ? Promise.resolve(ok) : setModel({ appSessionId, model })),
      setEffort: (next) => (next === status.effort ? Promise.resolve(ok) : setEffort({ appSessionId, effort: next })),
      fast: {
        view: fastGreyed === null ? fastView(status.fastMode, shownRow) : { ...fastView(status.fastMode, shownRow), disabled: fastGreyed },
        pending: fastPending(requests, appSessionId, status),
        offered: shownRow?.supportsFastMode === true,
        closed: fastGreyed,
        set: (on) => applyFlagSettings({ appSessionId, settings: { fastMode: on } }),
      },
      unstarted: false,
    };
  }, [appSessionId, models, status, requests, effort, fastGreyed]);
}

// An unstarted session: C7's frame binding over C10's setup intent (the chip writes the same intent the same way), the
// user's own settings on the machine it starts on naming what the session's default runs (the hook's, null while unknown).
function useIntentBinding(appSessionId: AppSessionId): Binding | null {
  const setup = useSetupIntent(appSessionId);
  const starting = useComposerStore((s) => isStarting(s, appSessionId));
  const defaults = setup?.options.defaults ?? null;
  // the owner's observation set 4: the catalogue is read again as the menu opens, so a list the engine host learned since
  // the tab mounted (the prestart engine's, a session launched meanwhile) is the one shown, the composer's chips' too
  const refresh = setup?.options.refreshModels;
  useEffect(() => {
    refresh?.();
  }, [refresh]);
  if (!setup) return null;
  const bound = intentBindings(setup, { starting }, defaults).model;
  const { model, effort } = bound.value;
  const startUnknown = model === null && defaults === null; // the UX wave (obs 4): the effort view names none
  const write = async (next: { model: string | null; effort: Effort | null }): Promise<ControlAnswer> => {
    const result = await bound.set(next);
    return result.ok ? ok : { ok: false, error: result.error, caption: null };
  };
  return {
    models: bound.options,
    current: model,
    shown: startUnknown ? null : (model ?? defaults?.model ?? DEFAULT_ROW),
    pending: false,
    effort, // the person's choice alone: what a chat with none runs at is not known here (`intentModelName`)
    overridden: effort !== null,
    mode: setup.intent.permissionMode,
    disabled: bound.disabled,
    // a model that does not admit the effort the intent holds takes none (the engine's own default for it)
    setModel: (next) => {
      const levels = effortLevelsOf(rowOf(bound.options, next ?? DEFAULT_ROW) ?? rowFor(bound.options, next ?? DEFAULT_ROW));
      return write({ model: next, effort: effort !== null && !levels.includes(effort) ? null : effort });
    },
    setEffort: (next) => write({ model, effort: next }),
    fast: null,
    unstarted: true,
    modelListOrigin: setup.options.modelListOrigin,
    loading: setup.options.modelsLoading === true,
    unavailable: setup.options.modelsUnavailable ?? null,
    startUnknown,
  };
}

// P5 O9 M5: a session another process runs, driven through its controls port (lane A): the port's model binding (the
// bridge's catalog, its override, and a change that sends only what moved). The bridge's override applies to the main
// loop's requests only, which the footnote says (the owner's Q1). Pending is never shown: the override takes at once.
function useDrivenBinding(appSessionId: AppSessionId): Binding | null {
  const controls = useSessionControls(appSessionId);
  const terminal = useLaneAState(appSessionId);
  const reads = controls !== null && controls.turn() !== null;
  useEffect(() => {
    if (reads) readMachineModels(appSessionId); // as the menu opens: a list the engine host learned since the last read
  }, [appSessionId, reads]);
  if (!controls || controls.turn() === null) return null;
  const bound = controls.bindings().model;
  const { model, effort } = bound.value;
  const running = rowRunning(bound.options, model ?? terminal?.model ?? null)?.value ?? null; // the row of an id, which is what both report
  const write = async (next: { model: string | null; effort: Effort | null }): Promise<ControlAnswer> => {
    const result = await bound.set(next);
    return result.ok ? ok : { ok: false, error: result.error, caption: null };
  };
  return {
    models: bound.options,
    current: model === null ? null : running,
    shown: running ?? terminal?.model ?? null,
    pending: false,
    effort: effort ?? EffortSchema.safeParse(terminal?.effort).data ?? null, // what it runs at, as the chip says; Reset is the override's alone
    overridden: effort !== null,
    mode: null,
    disabled: bound.disabled,
    setModel: (next) => write({ model: next, effort }),
    setEffort: (next) => write({ model, effort: next }),
    fast: null,
    unstarted: false,
    shownName: bound.name?.name ?? null,
    autoUnreported: true,
    note: SELECTOR.terminalOnly,
  };
}

// P2-A start (2026-10-09; the execution document §5.6): a session with a record and no ready process. The options are
// the route's catalogue and the models the engine last listed for it; the row checked is the record's requested model,
// with the model the engine last ran named beside it. A choice is marked pending, starts the session (`chip`), then
// applies as a live session's does; the live binding's pending-until-confirmed takes over once the status is ready. An
// attempt that does not end ready clears the mark and says why. Fast mode and the route need the live status: hidden.
type DormantChoice = { model: string | null } | { effort: Effort | null };
function useDormantBinding(appSessionId: AppSessionId): (Binding & { choosing: boolean }) | null {
  const record = useSessions((s) => s.records.get(appSessionId) ?? null);
  const status = useSessions((s) => s.engine.get(appSessionId) ?? null);
  const availability = useAvailability(appSessionId);
  const listed = useComposerStore((s) => listedModelsOf(s, appSessionId));
  const catalogue = useModelCatalogue(machineOf(appSessionId), routeOf(status, record), false, record?.directory ?? null);
  const { facts } = useObservedFacts(appSessionId, { enabled: record !== null && status?.process !== 'ready' });
  // P2-F S chip (review): a model choice is held in the shared request memory (widgets/model.ts), so the composer's
  // chip names it while the session starts; the effort choice stays local
  const held = useModelRequests((s) => heldModel(s, appSessionId, status));
  const [choice, setChoice] = useState<DormantChoice | null>(null);
  if (!record) return null;
  const models: readonly ModelRow[] = listed && listed.length > 0 ? listed : (catalogue ?? []);
  const reported = status && (status.model.requested !== null || status.model.resolved !== null) ? status.model : record.model;
  const { asked, pending } = modelAsk(held, reported, models);
  const effort = choice && 'effort' in choice ? choice.effort : (EffortSchema.safeParse(record.effort).data ?? null);
  const observed = facts?.model ?? null;
  const apply = async (next: DormantChoice, write: () => Promise<ControlAnswer>): Promise<ControlAnswer> => {
    setChoice(next);
    if ('model' in next) startModelRequest(appSessionId, next.model);
    try {
      const outcome = await acquireSession(appSessionId, 'chip');
      if (outcome.status !== 'ready') return { ok: false, error: refusalWords(outcome) ?? outcome.status, caption: null };
      return await write();
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), caption: null };
    } finally {
      if ('model' in next) endModelStart(appSessionId);
      setChoice(null);
    }
  };
  return {
    models,
    current: asked === null ? null : (rowOf(models, asked)?.value ?? asked),
    shown: pending ? (asked ?? DEFAULT_ROW) : (asked ?? observed?.value ?? record.model.resolved),
    pending,
    effort,
    overridden: effort !== null,
    mode: record.permissionMode.effective,
    disabled: availabilityRefusal(availability, record.holder),
    setModel: (model) => apply({ model }, () => setModel({ appSessionId, model })),
    setEffort: (next) => apply({ effort: next }, () => setEffort({ appSessionId, effort: next })),
    fast: null,
    unstarted: false,
    observed: observed ? { model: observed.value, at: observed.at } : null,
    choosing: choice !== null,
  };
}
// P2-A end

// The account the gateway note names: the session's pinned account, else the relay's routing account.
function useRoutingAccount(appSessionId: AppSessionId): string {
  const engineSessionId = useSessions((s) => s.engine.get(appSessionId)?.engineSessionId ?? s.records.get(appSessionId)?.engineSessionId ?? null);
  return useUsage((s) => {
    const snapshot = s.snapshot?.available ? s.snapshot : null;
    const uuid = (engineSessionId === null ? undefined : s.pinsFor[engineSessionId]) ?? snapshot?.drainTarget;
    return snapshot?.accounts.find((a) => a.uuid === uuid)?.email ?? MODEL.routingAccount;
  });
}

const EFFORT_NAMES: readonly string[] = EffortSchema.options;
const ICON_BUTTON = 'flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';
// the fast-mode row's switch (UX wave U4a, decision 20), the widgets' own (McpWidget, plugins/manage)
const SWITCH = 'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border border-border outline-accent focus-visible:outline-2 disabled:opacity-50';
const ROW = 'flex w-full min-w-0 cursor-default items-start gap-2 rounded-md px-2 py-1.75 text-left outline-accent hover:bg-bg-hover focus-visible:-outline-offset-2 focus-visible:outline-2 aria-checked:bg-bg-active disabled:text-fg-faint disabled:hover:bg-transparent';

// The stepped slider over the levels the model admits (Claude Desktop's "Faster … Smarter"); the arrows, Home and End
// move it. UX wave U4a (O-32, decision 20): the whole 28 px track is the target: a press picks the nearest level and a
// drag follows the pointer, committing once where it is released; the dots stay marks. Nothing on it while the effort
// is unknown. `focusOnMount`: ⇧⌘E's request, which puts the keyboard here when the slider first draws.
function EffortSlider({ levels, value, unset, disabled, focusOnMount, onChange }: { levels: readonly Effort[]; value: Effort | null; unset: string; disabled: boolean; focusOnMount: boolean; onChange(level: Effort): void }) {
  const [dragged, setDragged] = useState<Effort | null>(null); // the level under a held press, until its release
  const shown = dragged ?? value;
  const at = shown === null ? -1 : levels.indexOf(shown);
  const focus = useRef(focusOnMount);
  const step = (to: number) => {
    const next = levels[Math.max(0, Math.min(levels.length - 1, to))];
    if (next !== undefined && next !== value && !disabled) onChange(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: levels.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    step(at === -1 && (event.key === 'ArrowLeft' || event.key === 'ArrowDown') ? 0 : moves[event.key]);
  };
  const percent = (i: number) => (levels.length === 1 ? 50 : (i / (levels.length - 1)) * 100);
  // the level nearest the pointer along the track
  const nearest = (track: HTMLElement, clientX: number): Effort => {
    const { left, width } = track.getBoundingClientRect();
    const share = width <= 0 ? 0 : Math.max(0, Math.min(1, (clientX - left) / width));
    return levels[levels.length === 1 ? 0 : Math.round(share * (levels.length - 1))];
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragged(nearest(event.currentTarget, event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragged !== null) setDragged(nearest(event.currentTarget, event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragged === null) return;
    const level = nearest(event.currentTarget, event.clientX);
    setDragged(null);
    step(levels.indexOf(level));
  };
  return (
    <div className="flex flex-col gap-1 px-4 pb-1">
      <div
        ref={(element) => {
          if (element && focus.current) {
            focus.current = false;
            element.focus();
          }
        }}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={SELECTOR.effort}
        aria-valuemin={0}
        aria-valuemax={levels.length - 1}
        aria-valuenow={at === -1 ? undefined : at}
        aria-valuetext={at === -1 ? unset : SELECTOR.position(EFFORT_WORDS[levels[at]], at + 1, levels.length)}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDragged(null)}
        className={`relative h-7 touch-none rounded-sm outline-accent select-none focus-visible:outline-2 ${disabled ? '' : 'cursor-pointer'}`}
      >
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-bg-active" />
        {at > 0 && <span aria-hidden className="absolute top-1/2 left-0 h-0.5 -translate-y-1/2 rounded-full bg-accent" style={{ width: `${percent(at)}%` }} />}
        {levels.map((level, i) => (
          <span
            key={level}
            data-level={level}
            title={EFFORT_WORDS[level]}
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${i === at ? 'size-3.5 bg-accent ring-2 ring-bg-overlay' : `size-1.5 ${i < at ? 'bg-accent' : 'bg-fg-faint'}`}`}
            style={{ left: `${percent(i)}%` }}
          />
        ))}
      </div>
      <div aria-hidden className="flex justify-between text-ui-sm text-fg-muted">
        <span>{SELECTOR.faster}</span>
        <span>{SELECTOR.smarter}</span>
      </div>
    </div>
  );
}

// A row's check; the word cut (P549): the checked row's change on its way (a named model's or Default's) is a quiet
// spinner in the check's place, named by the word it replaced.
function Check({ on, pending }: { on: boolean; pending: boolean }) {
  if (on && pending) {
    return (
      <span className="mt-1 flex w-3 shrink-0 justify-center">
        <QuietSpinner label={SELECTOR.setting} />
      </span>
    );
  }
  return <CheckIcon className={`mt-0.75 size-3.5 text-accent ${on ? '' : 'invisible'}`} />;
}

// One menu item of the model list.
function ModelItem({ entry, position, checked, proposed, pending, locked, choose }: { entry: ModelEntryView; position: number; checked: boolean; proposed: boolean; pending: boolean; locked: boolean; choose(): void }) {
  return (
    <button type="button" role="menuitemradio" title={entry.value} aria-keyshortcuts={position <= 9 ? String(position) : undefined} aria-checked={checked} data-proposed={proposed || undefined} disabled={locked} onClick={choose} className={`${ROW} ${proposed ? 'bg-bg-active' : ''}`}>
      <Check on={checked} pending={pending} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium">{entry.displayName}</span>
          {entry.window !== null && (
            <span aria-label={MODEL.window(tokens(entry.window))} title={MODEL.window(tokens(entry.window))} className="shrink-0 rounded-sm border border-border px-1 text-ui-sm text-fg-muted">
              {tokens(entry.window)}
            </span>
          )}
        </span>
        {entry.description && <span className="truncate text-ui-sm text-fg-muted" title={entry.description}>{entry.description}</span>}
        {entry.cannotHoldAuto && <span className="text-ui-sm text-fg-faint">{MODEL.cannotHoldAuto}</span>}
      </span>
      {position <= 9 && <kbd aria-hidden className="ml-auto self-center font-ui text-ui-sm text-fg-muted tabular-nums">{position}</kbd>}
    </button>
  );
}

// Arrow keys explore; Enter or a digit chooses. Don't leak a navigation key into the editor during composition.
function navigateModels(event: KeyboardEvent<HTMLDivElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  if (!rows.length) return;
  event.preventDefault();
  const index = rows.findIndex((row) => row === event.target);
  const last = rows.length - 1;
  const to = event.key === 'Home' ? 0 : event.key === 'End' ? last
    : event.key === 'ArrowDown' ? (index + 1) % rows.length : index <= 0 ? last : index - 1;
  rows[to]?.focus();
}

function LastKnownList({ at }: { at: string | null }) {
  // The shared clock can still precede a cache write made between ticks.
  const [opened] = useState(() => Date.now());
  const now = Math.max(opened, useNow());
  const age = at === null ? NaN : now - Date.parse(at);
  if (!(age >= 0)) return SELECTOR.lastKnown;
  return SELECTOR.lastKnownAt(age < 60_000 ? SELECTOR.underMinute : formatAgo(age, { narrow: true }));
}

// The context window in force in a running session, as its engine last said it; null for one that runs nothing, and for a
// terminal session whose reading was of another model than `id`, the one it is on now.
function useWindowInForce(appSessionId: AppSessionId, id: string | null): number | null {
  const live = useSessions((s) => (s.engine.get(appSessionId)?.process === 'ready' ? (s.digests.get(appSessionId)?.context?.maxTokens ?? null) : null));
  const terminal = useLaneAContext(appSessionId)?.window?.maxTokens ?? null;
  const read = useLaneAReading(appSessionId)?.answer.model;
  return live ?? (id !== null && read !== undefined && bareModel(read) === bareModel(id) ? terminal : null);
}

function SelectorBody({ name, args, binding, state, error, appSessionId, focusSlider }: { name: Name; args: string; binding: Binding; state: string; error: string | null; appSessionId: AppSessionId; focusSlider: boolean }) {
  const account = useRoutingAccount(appSessionId);
  const [view, setView] = useState<View>(name === 'model' ? 'model' : 'effort');
  useEffect(() => setChipView(appSessionId, view), [appSessionId, view]); // UX wave U4a M5: the menu chords read the view on screen
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error: string; caption: string | null } | null>(null);
  const [fastAsk, setFastAsk] = useState<'on' | null>(null);
  const [proposed, setProposed] = useState<string | null>(null); // `/model <name>` that the typed path left for a look first
  const [unknown, setUnknown] = useState<string | null>(null);

  // the palette's argument, taken once the catalogue is known (state adjusted while rendering, as React advises)
  const [argsTaken, setArgsTaken] = useState(false);
  const arg = args.trim();
  if (!argsTaken && binding.models.length > 0) {
    setArgsTaken(true);
    if (arg !== '' && name === 'model') {
      const row = rowNamed(binding.models, arg);
      if (row) setProposed(row.value);
      else setUnknown(MODEL.unknownArg(arg));
    } else if (arg !== '' && name === 'effort' && !EFFORT_NAMES.includes(arg.toLowerCase()) && !['auto', 'default'].includes(arg.toLowerCase())) setUnknown(SELECTOR.unknownEffort(arg));
    else if (name === 'fast' && arg.toLowerCase() === 'on' && binding.fast && binding.fast.view.disabled === null && !binding.fast.view.checked) setFastAsk('on');
  }

  const locked = busy || binding.disabled !== null;
  const run = async (write: () => Promise<ControlAnswer>): Promise<boolean> => {
    setBusy(true);
    setFailure(null);
    try {
      const answer = await write();
      if (!answer.ok) setFailure({ error: answer.error, caption: answer.caption });
      return answer.ok;
    } finally {
      setBusy(false);
    }
  };

  const shownRow = rowFor(binding.models, binding.shown) ?? rowOf(binding.models, binding.shown);
  // the running model's window is the one the engine reports for the session; the others' what the machine's settings give
  const inForce = useWindowInForce(appSessionId, shownRow?.resolvedModel ?? shownRow?.value ?? null);
  const running = inForce === null || binding.pending || shownRow === undefined ? null : { value: shownRow.value, window: inForce };
  const { claude, gateway } = presentModels(binding.models.filter((m) => m.value !== DEFAULT_ROW), { autoUnreported: binding.autoUnreported, running });
  // the row checked: the one asked for, else (the session's default) the one it runs or will start on, when that is known
  const checked = binding.current !== null && binding.current !== DEFAULT_ROW ? binding.current : binding.startUnknown === true ? null : (shownRow?.value ?? null);
  const list = useRef<HTMLDivElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);
  const entered = useRef(false);
  useLayoutEffect(() => {
    const menu = list.current;
    if (view !== 'model') {
      if (entered.current) reopen.current?.focus({ preventScroll: true });
      entered.current = false;
      return;
    }
    // The live catalogue may arrive after opening. Keep focus on the list while it loads, then hand it to
    // the requested or checked row. Never take it back from someone already adjusting effort.
    if (!menu || (entered.current && document.activeElement !== menu)) return;
    entered.current = true;
    const row = menu.querySelector<HTMLButtonElement>('[data-proposed]') ?? menu.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    const target = row ?? menu.querySelector<HTMLButtonElement>('button');
    (target && !target.disabled ? target : menu).focus({ preventScroll: true });
    if (target) menu.scrollTop = target.offsetTop - menu.clientHeight / 2 + target.offsetHeight / 2;
  }, [view, checked, proposed, binding.models.length]);

  const levels = effortLevelsOf(shownRow);
  const unset = binding.unstarted ? SELECTOR.effortDefault : SELECTOR.effortUnknown; // the effort's words with no level to show
  const modelName = (shownRow && titleOf(shownRow)) ?? binding.shownName ?? aliasOf(binding.shown, binding.models) ?? SELECTOR.model;

  // UX wave U4a (decision 20): the fast-mode row, where the model offers it, it is on or a change is on its way; its line
  // the pending word, then why this route has no switch (before the engine's own reason), today's reason or cooling
  // down, else none (the word cut, P541: the switch shows on or off)
  const fast = binding.fast;
  const fastRow = fast && (fast.offered || fast.view.checked || fast.pending) ? { view: fast.view, line: fast.pending ? MODEL.pending : (fast.closed ?? fast.view.caption) } : null;

  const choose = async (model: string) => {
    setProposed(null);
    if (model === checked) return setView('effort'); // the model it already runs or starts on: nothing to set
    if (await run(() => binding.setModel(model))) setView('effort');
  };
  const setFast = (on: boolean) => {
    setFastAsk(null);
    if (binding.fast) void run(() => binding.fast!.set(on));
  };

  const noteFor = binding.shown !== null && showsGatewayNote(proposed ?? binding.current ?? binding.shown, binding.mode);
  const gatewayNote = noteFor && (
    <p role="note" className="m-0 border-l-2 border-info px-2 text-ui-sm">
      {MODEL.gatewayNote(account)}
    </p>
  );
  const alert = failure && (
    <p role="alert" className="m-0 px-2 text-ui-sm text-danger">
      {failure.error}
      {failure.caption && <span className="block text-fg-muted">{failure.caption}</span>}
    </p>
  );
  // P2-A: a dormant session's selector reads nothing of the engine (its options are the catalogue's); it says only why a
  // choice cannot start it. The word cut (P535): a start or a read under way is a quiet spinner named by its words
  const status = state === 'unavailable' || state === 'error' ? error : null;
  const wait = state === 'starting' ? FRAME.starting : state === 'loading' || binding.loading === true ? SELECTOR.reading : null;
  const observedRow = binding.observed ? rowFor(binding.models, binding.observed.model) : undefined;
  const observedName = observedRow ? titleOf(observedRow) : (binding.observed?.model ?? null);

  const effortView = (
    <div data-view="effort" role="group" aria-label={SELECTOR.effortView} className="flex flex-col gap-1 p-1.5">
      {view === 'effort' && (
        <button ref={reopen} type="button" aria-label={SELECTOR.openModels(modelName)} onClick={() => setView('model')} className="flex h-8 min-w-0 items-center justify-between gap-2 rounded-md px-2 font-medium outline-accent hover:bg-bg-hover focus-visible:outline-2">
          <span className="truncate">{modelName}</span>
          <ChevronDownIcon className="size-4" />
        </button>
      )}
      <div className="flex min-h-8 items-center gap-2 pl-2">
        {levels.length > 0 && <span className="text-ui-sm text-fg-muted">{SELECTOR.effort}</span>}
        <span data-effort-title className="flex-1 text-ui-sm font-medium">
          {levels.length === 0 ? SELECTOR.noEffort : binding.effort ? EFFORT_WORDS[binding.effort] : unset}
        </span>
        <Tip content={SELECTOR.resetTip}>
          <button type="button" aria-label={SELECTOR.reset} disabled={locked || !binding.overridden} onClick={() => void run(() => binding.setEffort(null))} className={ICON_BUTTON}>
            <Mark className="size-4">
              <path d="M3.2 8a7.1 7.1 0 1 1 1.3 6.5M3 3.2v5h5" strokeWidth="1.8" />
            </Mark>
          </button>
        </Tip>
      </div>
      {levels.length > 0 && <EffortSlider levels={levels} value={binding.effort !== null && levels.includes(binding.effort) ? binding.effort : null} unset={unset} disabled={locked} focusOnMount={focusSlider} onChange={(level) => void run(() => binding.setEffort(level))} />}
      {unknown && view === 'effort' && <p className="m-0 px-2 text-ui-sm text-warning">{unknown}</p>}
      {binding.pending && <p className="m-0 px-2 text-ui-sm text-fg-muted">{MODEL.pending}</p>}
      {binding.observed && observedName && !binding.pending && (
        <p data-model-observed className="m-0 px-2 text-ui-sm text-fg-muted">
          {observedName} · {FRESHNESS.lastObserved(binding.observed.at)}
        </p>
      )}
      {view === 'effort' && gatewayNote}
      {status && <p className="m-0 px-2 text-ui-sm text-fg-muted">{status}</p>}
      {/* Keep the quiet timer running as the catalogue folds; never restart the wait on navigation. */}
      {wait && (
        <div className={view === 'effort' ? 'flex px-2' : 'hidden'} hidden={view !== 'effort'}>
          <QuietSpinner label={wait} />
        </div>
      )}
      {view === 'effort' && alert}
      {fastRow && fastAsk === 'on' && (
        <div role="group" aria-label={MODEL.fast} className="flex flex-col gap-1 border-l-2 border-warning px-2 text-ui-sm">
          <p className="m-0">{MODEL.fastWarning}</p>
          <span className="flex gap-2">
            <button type="button" className="text-fg-muted underline-offset-2 hover:underline" onClick={() => setFastAsk(null)}>
              {binding.mode === 'auto' ? MODEL.keepAuto : MODEL.cancel}
            </button>
            <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => setFast(true)}>
              {MODEL.turnOn}
            </button>
          </span>
        </div>
      )}
      {fastRow && (
        <div data-fast-row className="flex min-w-0 items-center gap-2 border-t border-border px-2 pt-1.5">
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{MODEL.fast}</span>
            {fastRow.line && <span className="truncate text-ui-sm text-fg-muted">{fastRow.line}</span>}
          </span>
          {/* the word cut (P543): no tooltip repeating the label; a greyed switch keeps the keyboard and owns its reason */}
          <UnavailableButton reason={fastRow.view.disabled}>
            <button
              type="button"
              role="switch"
              aria-checked={fastRow.view.checked}
              aria-label={MODEL.fast}
              disabled={locked && fastRow.view.disabled === null}
              onClick={() => (fastRow.view.checked ? setFast(false) : setFastAsk('on'))}
              className={`${SWITCH} ${fastRow.view.checked ? 'bg-accent' : 'bg-bg-active'} aria-disabled:opacity-50`}
            >
              <span aria-hidden className={`absolute size-3 rounded-full bg-bg-raised ${fastRow.view.checked ? 'right-0.5' : 'left-0.5'}`} />
            </button>
          </UnavailableButton>
        </div>
      )}
    </div>
  );

  // the first group draws no rule above it: no Default row stands before it any more
  const group = (label: string, entries: ModelEntryView[], offset: number) =>
    entries.length > 0 && (
      <div role="group" aria-label={MODEL.list(label)} className={`flex flex-col ${offset === 0 ? '' : 'mt-1 border-t border-border pt-1'}`}>
        {entries.map((entry, index) => (
          <ModelItem key={entry.value} entry={entry} position={offset + index + 1} checked={entry.value === checked} proposed={entry.value === proposed} pending={binding.pending} locked={locked} choose={() => void choose(entry.value)} />
        ))}
      </div>
    );

  // the model view's last line: the driven session's own, else a started session's scope; a new chat's has none (the
  // word cut, P555)
  const footnote = binding.note ?? (binding.unstarted ? null : SELECTOR.sessionOnly);
  const originId = useId();
  const origin = view === 'model' && binding.modelListOrigin?.source !== 'live' ? binding.modelListOrigin : null;
  const modelView = (
    <div hidden={view !== 'model'} data-view="model" role="group" aria-label={SELECTOR.modelView} className="flex flex-col gap-1 border-b border-border p-1.5">
      <div className="flex min-h-8 items-center gap-2 pl-2">
        <h3 className="m-0 flex-1 text-ui font-medium">{SELECTOR.model}</h3>
        {origin && (
          <span id={originId} className="text-ui-sm text-fg-muted tabular-nums">
            {origin.source === 'builtin' ? SELECTOR.builtInFallback : <LastKnownList key={origin.at} at={origin.at} />}
          </span>
        )}
        <button type="button" aria-label={SELECTOR.back} onClick={() => setView('effort')} className={ICON_BUTTON}>
          <ChevronDownIcon className="size-4 rotate-180" />
        </button>
      </div>
      {unknown && view === 'model' && <p className="m-0 px-2 text-ui-sm text-warning">{unknown}</p>}
      <div ref={list} role="menu" tabIndex={-1} onKeyDown={navigateModels} aria-label={SELECTOR.models} aria-describedby={origin ? originId : undefined} className="relative flex max-h-[clamp(112px,calc(var(--radix-popover-content-available-height,480px)_-_212px),312px)] flex-col overflow-y-auto overscroll-contain outline-none">
        {binding.models.length === 0 && status === null && wait === null && <p className="m-0 px-2 py-1 text-ui-sm text-fg-muted">{binding.unavailable ?? MODEL.none}</p>}
        {/* a read or a start under way, above whatever rows the catalogue already gives */}
        {wait && (
          <div className="flex px-2 py-1">
            <QuietSpinner label={wait} />
          </div>
        )}
        {group(MODEL.group.claude, claude, 0)}
        {group(MODEL.group.gateway, gateway, claude.length)}
      </div>
      {view === 'model' && gatewayNote}
      {view === 'model' && alert}
      {footnote && <p className="m-0 px-2 pt-0.5 text-ui-sm text-fg-faint">{footnote}</p>}
    </div>
  );

  // UX wave U4a (decision 21): in the model view a digit picks the row drawn at that place, as a click on it does;
  // nothing while the rows are disabled
  const drawn: ModelEntryView[] = [...claude, ...gateway];
  const onDigit = (event: KeyboardEvent<HTMLDivElement>) => {
    const place = view === 'model' && !event.nativeEvent.isComposing ? digitOf(event) : null;
    if (place === null) return;
    event.preventDefault();
    if (locked || place > drawn.length) return;
    void choose(drawn[place - 1]!.value);
  };

  return (
    <div data-widget={name} data-model-selector={view} onKeyDown={onDigit} className="text-ui">
      {modelView}
      {effortView}
    </div>
  );
}

// `close` is the chip's: the menu stays open through a choice and closes on Esc or outside.
function ModelSelector({ name, appSessionId, args }: { name: Name; appSessionId: AppSessionId; args: string; close(): void }) {
  const intent = useIntentBinding(appSessionId);
  const driven = useDrivenBinding(appSessionId); // P5 O9 M5
  const read = useEngineRead('session.listModels', { appSessionId }, { enabled: intent === null && driven === null });
  const listed = read.data?.models;
  useEffect(() => {
    if (listed) rememberListedModels(appSessionId, listed); // the composer's model chip names its model from these
  }, [appSessionId, listed]);
  const live = useLiveBinding(appSessionId, listed ?? []);
  // P2-A: a record with no ready process binds to its record; a choice in flight keeps that binding (and its pending
  // mark) until it has applied, then the live binding takes over
  const dormant = useDormantBinding(appSessionId);
  const ready = useSessions((s) => s.engine.get(appSessionId)?.process === 'ready');
  const binding = intent ?? driven ?? (dormant && (!ready || dormant.choosing) ? dormant : ready ? live : null);
  const focusSlider = useComposerStore((s) => s.chipWidgets.get(appSessionId)?.focus === 'slider'); // ⇧⌘E's request
  if (!binding) return <p className="m-0 p-3 text-ui-sm text-fg-muted">{NOT_YET}</p>;
  const state = intent || binding === driven ? 'ready' : binding === dormant ? (read.state === 'unavailable' || read.state === 'starting' ? read.state : 'ready') : read.state;
  return <SelectorBody name={name} args={args} binding={binding} state={state} error={intent || binding === driven ? null : read.error} appSessionId={appSessionId} focusSlider={focusSlider} />;
}

// The three palette names, one selector opened at its view.
export function modelSelector(name: Name) {
  return function NamedModelSelector(props: { appSessionId: AppSessionId; args: string; close(): void }) {
    return <ModelSelector name={name} {...props} />;
  };
}
