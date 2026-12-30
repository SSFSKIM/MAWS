// The frame's chips and their two sources (C7 execution document, "Composer public surface" Frame bindings, "Composer
// frame", "Unstarted sessions"): every chip takes a binding (value, options, why it is disabled, and a set that
// answers the engine's or the intent's verdict), so the chips never know which store is behind them. An unstarted
// session binds to C10's setup intent, every chip writing through the hook's `patch` and all of them disabled with one
// reason while the first send is starting or C10 holds the message. A live session binds to C3: model and effort
// through `session.setModel` and `session.setEffort`, the mode through the shared mode menu's binding (M5), additional
// directories through `session.applyFlagSettings` (`/add-dir` is gated to remote entrypoints headless, SPEC 28 §22);
// location and branch are read-only under a live engine: where a session runs is fixed once it starts (§19, the C8
// recomposition entry). New chat (2026-10-01, the owner's ruling after Codex's new-thread composer): an unstarted
// tab chooses where it runs in the project row above the box (the project chip with its read-only branch, and the
// Worktree checkbox), so the toolbar's location chip is a started session's and only reads.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D11 and §H): an unstarted new chat's intent also
// binds the "+" menu's Tools submenu, the set of MAWS's tools it starts with, where that choice is honoured (a spine
// that knows it, the chat starting on its own machine); a fork, a started or ended session and every other case bind
// no submenu.
import { workspaceDirectoriesOf } from '@shared/sessions/directories';
import type { Effort } from '@shared/engine/launch-spec';
import { EffortSchema } from '@shared/engine/launch-spec';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { UserEngineDefaults } from '@shared/ipc/schema/settings';
import type { SessionRecord } from '@shared/graph/session';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ListModelsResponse } from '@shared/wire/control';
import { ipc } from '../../ipc/client';
import { branchLabel, type GitBranchAnswer } from '../../sessions/branch-label'; // W9 (H2)
import { workingBranch, workingFolder } from '@shared/sessions/working-folder'; // UX wave U8c-2
import { liveModeBinding, MODE_OPTIONS, MODE_REFUSAL_WORDS, type ModeBinding } from '../../statusline';
import type { Availability } from '@shared/ipc/schema/session'; // P2-A
import { acquireSession, refusalWords } from '../../sessions/acquire'; // P2-A
import type { LastRun } from '../../sessions/observed';
import type { Capability } from '../../session/controls/types';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import { availabilityRefusal } from '../../sessions/availability'; // P2-A
import { locationPath, type HookResult, type ModelInfo, type SetupIntentHook, type SetupProject } from '../setup-intent';
import { ENDED, MESSAGE_HELD, STARTING } from '../submit/submit-state';
import { DEFAULT_ROW, modelAsk, modelName, NO_MODEL, type HeldAsk, type ModelName } from '@shared/sessions/model-label';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421

export interface ChipBinding<V, O = never> {
  value: V;
  options: O[];
  disabled: string | null;
  set: (v: V, progress?: (phase: ChipPhase) => void) => Promise<HookResult>; // P2-A: `progress` hears a start before the change
}

// P2-A (2026-10-09): a live chip's change on a session with no ready process starts it first, then applies
export type ChipPhase = 'starting' | 'applying';

export interface ModelChoice {
  model: string | null;
  effort: Effort | null;
}

// W3: the model chip's binding carries its words, worked out here from the session's source: the intent with the user's
// own settings while unstarted, the engine's status and effective effort once live. UX wave U4a (decision 19): `label` is
// the whole text of `modelName` (@shared/sessions/model-label.ts), "Opus 5.5 Fast High", or "Model" while nothing names a
// model; `name` its parts, which the chip draws (the name, then Fast and the effort muted) and its tooltip reads.
// `requested` (P2-F wave S, the sitting's A1.6): the words name a model the session asked for and the engine has not
// reported running yet (its last init frame named another); the chip marks it as the selector marks its row.
export type ModelBinding = ChipBinding<ModelChoice, ModelInfo> & { label: string; name: ModelName | null; requested?: boolean };

// The chip's words for a model's name: its whole text, or "Model" while nothing names one.
const modelWords = (name: ModelName | null): Pick<ModelBinding, 'label' | 'name'> => ({ label: name?.text ?? NO_MODEL, name });

// The toolbar's location chip (W2), read-only: where a started session runs, its branch, and why it cannot move.
export interface LocationView {
  path: string;
  branch: string | null;
  note: string | null; // a gate's reason, or what an unstarted chip stands for; none once started (the word cut, C22)
}

// New chat: the unstarted tab's project row, the hook's project facts with their writes gated as every chip's are.
export type ProjectRowBinding = SetupProject & { disabled: string | null };

export interface FrameBindings {
  terminalMedia?: Capability; // remote terminal: the picker and drop must agree on what can go
  location: LocationView; // the toolbar's LocationChip (W2), shown once the session has started
  project: ProjectRowBinding | null; // New chat: the row above the box on an unstarted tab (null once started)
  model: ModelBinding; // the toolbar's ModelChip; the selector C11 registers opens from it (W3)
  mode: ModeBinding; // the toolbar's ModeChip, on the shared mode menu (M5)
  directories: ChipBinding<string[]>; // the "+" menu's Add directory… (W10)
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D1, D11 and §H): the "+" menu's Tools submenu, the
  // set of MAWS's tools a new session starts with; null wherever the choice would not be honoured, and for a started session
  tools: ChipBinding<MawsToolSet> | null;
}

// Board ticket 421 (§H): whether the Tools submenu's choice would be honoured beyond the intent itself: the intent's
// machine's spine knows the choice (`useMachineMawsTools` answered a set), and the chat will not start on another
// machine, where Send's `session.spawn` carries no set and that machine's default applies.
export interface ToolsChoice {
  honoured: boolean;
  elsewhere: boolean;
}

const refused = (error: string) => async (): Promise<HookResult> => ({ ok: false, error });

// Whether a model option is the model named: a live session reports the resolved id, which C3's list names as an
// option's value or its `resolvedModel`. The chip shows and checks through it; the binding switches only when it differs.
export const modelMatches = (option: ModelInfo, model: string | null): boolean => model !== null && (option.value === model || (option as { resolvedModel?: string }).resolvedModel === model);

// ---- unstarted: C10's setup intent ------------------------------------------------------------------------------

// What an unstarted tab's chip names (W3): what the engine will use, the intent's own choice first, then the user's
// settings (`model`, read only), then the catalogue's `default` row resolved to its model. No status, so never Fast.
// The effort is the intent's alone: with none chosen the engine takes the user's per-model setting
// (`modelSettings[<id>].effortLevel`), else the model's own default, and reads the top-level `effortLevel` for older
// models only (its 2.1.337 bundle; spikes/protocol-probe/findings-p4-a2p-profile.txt, 1). `defaults` carries the top-level
// one alone, so it cannot say which will apply, and nothing is claimed. The UX wave (obs 4): none while the start is unknown (the hook's `defaults` null: another machine's, or
// not read yet) and the intent names no model, so the chip reads "Model" and the mode chip claims nothing about auto.
export function intentModelName(intent: Pick<SetupIntentHook['intent'], 'model' | 'effort'>, models: readonly ModelInfo[], defaults: UserEngineDefaults | null): ModelName | null {
  return modelName(intent.model ?? defaults?.model ?? DEFAULT_ROW, models, { effort: intent.effort });
}

export function intentBindings(hook: SetupIntentHook, gate: { starting: boolean }, defaults: UserEngineDefaults | null = null, tools: ToolsChoice = { honoured: false, elsewhere: false }): FrameBindings {
  const { intent, options } = hook;
  const gated = gate.starting ? STARTING : intent.message !== null ? MESSAGE_HELD : null;
  const through = <V>(write: (v: V) => Parameters<SetupIntentHook['patch']>[0]) => (gated === null ? (v: V) => hook.patch(write(v)) : refused(gated));
  const startUnknown = intent.model === null && options.defaults === null;
  const chosen = startUnknown ? undefined : options.models.find((m) => m.value === (intent.model ?? defaults?.model ?? DEFAULT_ROW));
  const project = hook.project ?? null;
  return {
    // a hook without project facts (the harness's stub) keeps the toolbar's chip, naming the intent's location
    location: { path: intent.location === null ? '' : locationPath(intent.location), branch: null, note: gated ?? 'Where this session will run' },
    project:
      project === null
        ? null
        : {
            ...project,
            disabled: gated,
            choose: gated === null ? (projectId) => project.choose(projectId) : refused(gated),
            newProject: gated === null ? () => project.newProject() : refused(gated),
            setWorktree: gated === null ? (on) => project.setWorktree(on) : refused(gated),
          },
    model: {
      value: { model: intent.model, effort: intent.effort },
      ...modelWords(startUnknown ? null : intentModelName(intent, options.models, defaults)),
      options: options.models,
      disabled: gated,
      set: through((m: ModelChoice) => ({ model: m.model, effort: m.effort })),
    },
    mode: {
      value: intent.permissionMode ?? defaults?.defaultMode ?? 'auto', // W3: what the launch passes for an intent that chose none
      options: MODE_OPTIONS.map((o) => o.mode),
      disabled: gated,
      refusal: null,
      autoUnavailable: chosen !== undefined && chosen.supportsAutoMode !== true ? MODE_REFUSAL_WORDS.auto_mode_model : null, // W3: absent is not auto
      set: through((permissionMode) => ({ permissionMode })),
    },
    directories: { value: intent.additionalDirectories, options: [], disabled: gated, set: through((additionalDirectories: string[]) => ({ additionalDirectories })) },
    // a set chosen and then left behind by choosing another machine stays on the intent, for when the person comes back
    tools:
      intent.kind === 'create' && tools.honoured && !tools.elsewhere
        ? { value: intent.mawsTools ?? FULL_MAWS_TOOL_SET, options: [], disabled: gated, set: through((mawsTools: MawsToolSet) => ({ mawsTools })) }
        : null,
  };
}

// ---- live: C3's session ---------------------------------------------------------------------------------------

type ModelOption = ListModelsResponse['models'][number];

// What the live chips read beside the status and the record: C3's `listModels`, the engine's workspace directories,
// git's answer for the branch, and a refresh of the rules after a directory was added. The two engine reads are control
// requests, so the composer makes them only when a chip that shows them opens (never per mount: many open sessions
// would each ask the engine, and a replayed engine refuses any request its journal did not record).
export interface LiveReads {
  models?: readonly ModelOption[] | null;
  modelNames?: readonly ModelInfo[] | null; // the route's model catalogue (`engine.models`), naming the model before any list is read
  effort?: Effort | null; // W3: the effort the engine runs at (`get_settings.applied.effort`), when known
  directories?: readonly string[] | null;
  git?: GitBranchAnswer | null; // W9 (H2): git's answer for the session's directory, null until it has one
  refresh?: () => void;
  // P2-F wave S (the review of S-chip): the model this renderer asked for and the engine has not reported since, held
  // for the selector and the chip alike (widgets/model.ts `heldModel`; `value` null: Default, `starting` while the
  // session starts for it); none when absent
  asked?: HeldAsk | null;
}

export { workspaceDirectoriesOf } from '@shared/sessions/directories';

// P2-A (2026-10-09; the execution document §5.6): a record with no ready process is writable by its availability: a
// model, effort, mode or directory choice starts the session (`chip`) and then applies as a live one's does; only a
// terminal or a job holding it, or its archive, refuses, in words. Without an availability the status decides.
// P5 O7 M2: `acquires` false for a lane B session on another machine, whose host resumes it for the change itself (main's
// remote adapter, under the change's one bound): no acquisition first, and what may change is the caller's to gate.
export function liveBindings(status: EngineSessionStatus | null, record: SessionRecord | null, reads: LiveReads = {}, client: MawsBridge = ipc, availability?: Availability | null, acquires = true): FrameBindings {
  const appSessionId = status?.appSessionId ?? record!.appId;
  const ready = status?.process === 'ready' || !acquires;
  const writable = ready ? null : availabilityRefusal(availability === undefined ? 'resumable' : availability, record?.holder ?? null);
  // P2-A: the acquisition a choice on a session with no ready process runs first; a refusal in words
  const acquired = async (progress?: (phase: ChipPhase) => void): Promise<HookResult | null> => {
    if (ready) return null;
    if (writable !== null) return { ok: false, error: writable };
    try {
      progress?.('starting');
      const outcome = await acquireSession(appSessionId, 'chip', {}, client);
      if (outcome.status === 'ready') progress?.('applying');
      return outcome.status === 'ready' ? null : { ok: false, error: refusalWords(outcome) ?? outcome.status };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
  // W3: named from the options this mount listed, else the route's catalogue; the effort the engine runs at, else the requested one
  const names = reads.models && reads.models.length > 0 ? reads.models : (reads.modelNames ?? []);
  // P2-F wave S (A1.6 and its review): one rule with the selector (`modelAsk`): the model asked for (the request the
  // selector holds, a dormant choice or an explicit Default included, else the status's or the launch's) is named and
  // marked requested until the engine reports running it, compared as exact ids through the catalogue; otherwise the
  // reported one. `default` is named by what it runs, and by no model when the catalogue cannot say.
  const reported = status && (status.model.requested !== null || status.model.resolved !== null) ? status.model : null;
  const facts = reported ?? record?.model ?? { requested: null, resolved: null };
  const { resolved } = facts;
  const ask = modelAsk(reads.asked ?? undefined, facts, names);
  const unconfirmed = ask.pending;
  const current: ModelChoice = { model: ask.explicit ? ask.asked : resolved, effort: status?.effort ?? null };
  const shownEffort = reads.effort !== undefined ? reads.effort : status ? status.effort : (EffortSchema.safeParse(record?.effort).data ?? null);
  // UX wave U4a (decision 19): Fast while the engine's status says fast mode is on; a record alone says none
  const named = (id: string | null) => modelName(id, names, { effort: shownEffort, fast: status?.fastMode.state === 'on' });
  const directories = [...new Set([...(reads.directories ?? []), ...(record?.additionalDirectories ?? [])])];
  return {
    // W9 (H2): the recorded branch only until git has answered; then git's, "detached", or none for a non-repository.
    // UX wave U8c-2 (M4 decisions 1, 3 and 10): the checkout the agent works in and the branch recorded for it, from the
    // record; the engine's status folder only while the window holds no record
    location: { path: record ? workingFolder(record).path : (status?.cwd ?? ''), branch: branchLabel(record ? workingBranch(record) : null, reads.git ?? null), note: null },
    project: null,
    model: {
      value: current,
      ...modelWords(unconfirmed ? named(ask.asked ?? DEFAULT_ROW) : named(resolved ?? ask.asked)),
      requested: unconfirmed,
      options: [...(reads.models ?? [])],
      disabled: writable,
      set: async (next) => {
        const refused = await acquired(); // P2-A
        if (refused) return refused;
        const picked = reads.models?.find((m) => m.value === next.model);
        // the model asked for, by its value or its resolved id; the reported one only while it is the one asked for
        const same = next.model === current.model || (picked !== undefined && modelMatches(picked, current.model)) || (!unconfirmed && next.model === resolved);
        if (!same) {
          const result = await client.invoke('session.setModel', { appSessionId, model: next.model });
          if (!result.ok) return { ok: false, error: result.error.message };
          if (!result.value.ok) return { ok: false, error: result.value.error ?? 'The engine refused the model' };
        }
        if (next.effort !== current.effort) {
          const result = await client.invoke('session.setEffort', { appSessionId, effort: next.effort });
          if (!result.ok) return { ok: false, error: result.error.message };
        }
        return { ok: true };
      },
    },
    mode: liveModeBinding({ appId: appSessionId, permissionMode: status?.permissionMode ?? record!.permissionMode, model: status?.model ?? record!.model }, status, reads.models ?? null, client, writable, acquires),
    directories: {
      value: directories,
      options: [],
      disabled: writable,
      // The engine's own list is read at the moment of the change (the chip's value may be the record's, or stale), and
      // the new directories are added to it: flag settings replace the list, so nothing the engine holds is dropped.
      set: async (next, progress) => {
        const refused = await acquired(progress); // P2-A
        if (refused) return refused;
        if (!acquires) return addOneDirectory(client, appSessionId, next, directories, reads);
        const rules = await client.invoke('session.listPermissionRules', { appSessionId });
        if (!rules.ok) return { ok: false, error: rules.error.message };
        const held = workspaceDirectoriesOf(rules.value.state.workspaceDirectories);
        const additionalDirectories = [...held, ...next.filter((d) => !held.includes(d))];
        const result = await client.invoke('session.applyFlagSettings', { appSessionId, settings: { permissions: { additionalDirectories } } });
        if (!result.ok) return { ok: false, error: result.error.message };
        reads.refresh?.();
        return { ok: true };
      },
    },
    tools: null, // board ticket 421: a started session keeps the set it started with (D1)
  };
}

async function addOneDirectory(client: MawsBridge, appSessionId: EngineSessionStatus['appSessionId'], next: string[], held: string[], reads: LiveReads): Promise<HookResult> {
  const directory = next.find((dir) => !held.includes(dir));
  if (!directory) return { ok: true };
  const result = await client.invoke('session.addDirectory', { appSessionId, directory });
  if (!result.ok) return { ok: false, error: result.error.message };
  reads.refresh?.();
  if (!result.value.saved) return { ok: false, error: 'The folder was added, but couldn’t be saved. It’s available until this chat next starts.' };
  return { ok: true };
}

// A session's chips over what it last ran (`useLastRun`, ../../sessions/observed.ts), where neither its record nor its bridge
// says: the model it is on, by the words the Environment card uses, and the mode it was in (a record of a session MAWS never
// ran has the default there, which nobody chose). While the mode can be chosen here the chip keeps the record's, which is what
// the next message starts the session in. A model still being asked for
// keeps its own name. Only the words change: what a choice does is the port's.
export function withLastRun(bindings: FrameBindings, last: LastRun | null, names: readonly ModelInfo[]): FrameBindings {
  if (last === null) return bindings;
  const { model, mode } = bindings;
  const known = names.length > 0 ? names : model.options;
  return {
    ...bindings,
    ...(!model.requested && { model: { ...model, ...modelWords(modelName(last.model, known, { effort: last.effort })) } }),
    ...(last.mode !== null && mode.disabled !== null && mode.reportedAt === undefined && (mode.value === null || last.foreign) && { mode: { ...mode, value: last.mode.value, unreported: false, reportedAt: Date.parse(last.mode.at), ...(mode.unreported && { disabled: LANE_A_WORDS.mode }) } }),
  };
}

// ---- neither: no intent, no status, no record (a session nothing knows yet, e.g. a scenario's new tab) ------------

export function endedBindings(reason: string = ENDED): FrameBindings {
  const none = refused(reason);
  return {
    location: { path: '', branch: null, note: reason },
    project: null,
    model: { value: { model: null, effort: null }, ...modelWords(null), options: [], disabled: reason, set: none },
    mode: { value: null, options: MODE_OPTIONS.map((o) => o.mode), disabled: reason, refusal: null, autoUnavailable: null, set: none },
    directories: { value: [], options: [], disabled: reason, set: none },
    tools: null,
  };
}
