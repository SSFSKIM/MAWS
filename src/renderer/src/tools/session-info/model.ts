// Session info's six sections as rows (C11 execution document, Interfaces "Session info tool"; §5.6; mockup 06 vignette
// 03 at Codex's key/value density, D-20): Engine, Model, Gateway, Permissions, Context·usage·cost, Hooks and MCP, from
// C5's stores, C7's usage windows, the routing facts, the lane and the four bounded reads. Pure: the view gathers the
// inputs and renders what this answers. A value not known yet reads `—`, never a guess. W2 (§5.5 as amended
// 2026-10-01): with the status line gone, the Route row carries the Direct⇄gateway switch as its action, with the reason
// when none is offered, and the usage rows carry the pace line the usage popover's footer showed.
// The word cut (M3): where a value came from, and when a dormant session reported it, is the value's tooltip (`tip`),
// not a note at rest (T253, P162); the Usage group keeps the pace and the cost, the context and the usage windows being
// the context ring's and the usage displays' (P176); a fact not known reads `—` (P174).
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, §H): Engine gains two rows for a session MAWS is
// running, the set of MAWS's tools its launch is served (`mawsToolsRows`).
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import type { GetHooksListingResponse, GetStatusResponse, ListPermissionRulesResponse, McpStatusResponse } from '@shared/wire/control';
import type { SessionWindows } from '../../stores/usage';
import { MODE_REFUSAL_WORDS, modeReported } from '../../statusline/mode-menu';
import { directLoginOf } from '../../gateway/direct-login';
import { MACHINE_ROUTE, type SwitchTarget } from '../../gateway/copy'; // P5 O7 M9: MACHINE_ROUTE, SwitchTarget
import { paceLine, type DirectLogin, type RoutingFacts } from '../../gateway/routing-facts';
import { present as presentMcp } from '../../widgets/McpWidget';
import { MODEL } from '../../widgets/copy';
import type { ModelRow } from '../../widgets/model';
import type { TerminalFacts } from '../../lane-a/bridge-facts';
import { DEFAULT_ROW, EFFORT_WORDS, modelAsk, modelName, type HeldAsk } from '@shared/sessions/model-label';
import { INFO, LANE } from './copy';
import { contestLine, holderLine } from '../../attention/derive'; // W7
import type { Lane } from './lane';
import { CONTROL_KEYS, type Capability, type ControlKey, type SessionControls } from '../../session/controls/types'; // P5 O9 M5
import { LANE_A_WORDS } from '../../session/controls/lane-a'; // P5 O9 M5
// C12 start
import type { BudgetState } from '@shared/ipc/schema/engine';
import { BUDGET } from '../../budget/copy';
// C12 end
import { BROWSER_COPY } from '../browser/copy'; // E4a
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set'; // board ticket 421
import { MAWS_TOOLS } from '../../settings-tab/copy'; // board ticket 421
// P2-A start (2026-10-09; X17)
import { TRANSCRIPT_LAUNCH, type Fact, type ObservedFactsAnswer } from '@shared/engine/observed-facts';
import { FRESHNESS } from '../../sessions/observed';
// P2-A end

// W2: `route` is the Direct⇄gateway switch, offering `targets` (the routing facts' own). UX wave U4a, the word cut (T253):
// `tip`, the value's tooltip, which the keyboard reaches (the Main row's raw model id; where a value came from); `note`,
// what stays after the value at rest (a state: a refusal, a model still setting, a mismatch, who holds the session).
export type InfoRow = { label: string; value: string; tip?: string; note?: string; action?: 'permissions' | 'route'; targets?: SwitchTarget[] };
export type InfoSection = { title: string; rows: InfoRow[] };
// A catalogue row as the model's name reads it (the listed models' and the route catalogue's alike).
type NamingRow = { value: string; displayName: string; resolvedModel?: string };

export interface SessionInfoInput {
  record: SessionRecord;
  status: EngineSessionStatus | null;
  digest: SessionDigest | null;
  facts: RoutingFacts;
  directLogin: DirectLogin | null;
  lane: Lane | null; // null without a status
  models: readonly ModelRow[] | null; // the session's listed catalogue, when C7 read one (an alias matched to its resolved id)
  // UX wave U4a (decision 19): the route's catalogue (`engine.models`), which the composer's chip names the model from
  // while no list has been read; the listed catalogue wins where there is one, as in the chip's binding
  modelNames?: readonly NamingRow[] | null;
  held: HeldAsk | null; // the model request this renderer holds for the session (widgets/model.ts `heldModel`), as the chip reads it
  windows: SessionWindows;
  budget: BudgetState | null; // C12: the engine host's memory budget, null before it answered
  browserTabs: { loaded: number; memoryKiB: number | null }; // E4a: the app's loaded browser tabs (the browser store's `loadedTabs`)
  now: number;
  // P2-A (X17): present while no process is live: the facts the engine host kept for the session (null when it kept
  // none), which the model, effort, mode, output style, plugin count and context rows show labelled with when
  observed?: { facts: ObservedFactsAnswer | null; loading: boolean };
  driven?: Pick<SessionControls, 'capability' | 'bindings'> | null; // P5 O9 M5: the port of a session driven through its terminal's bridge
  terminal?: TerminalFacts | null; // what that session's own process says through the bridge (lane-a/bridge-facts.ts)
  reads: {
    status: GetStatusResponse | null;
    rules: ListPermissionRulesResponse | null;
    hooks: GetHooksListingResponse | null;
    mcp: McpStatusResponse | null;
  };
}

const NONE = INFO.none;
// A path under a home directory, written from `~` (the renderer has no home of its own to ask).
export const homeAbbreviated = (path: string): string => path.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
const mb = (kib: number) => `${Math.round(kib / 1024)} MB`;
const usd = (n: number) => `$${n.toFixed(2)}`;

// C12 start: the memory budget beside the process tree (§4.4: "visible in Session info"): the sum of the live trees
// against the limit with the live sessions counted, and for a released session when and why. W7: with the budget off,
// the sum and the count without a limit.
export function budgetRows(budget: BudgetState | null, digest: SessionDigest | null): InfoRow[] {
  const sessions = budget === null ? 0 : budget.blocked.length + budget.settling + budget.candidates;
  const line = (b: BudgetState) => (b.enabled ? BUDGET.budgetLine(b.totalKiB, b.limitKiB, sessions) : BUDGET.budgetOffLine(b.totalKiB, sessions));
  const rows: InfoRow[] = [{ label: BUDGET.budgetLabel, value: budget === null ? NONE : line(budget), ...(budget !== null && { note: INFO.budgetScope }) }];
  if (digest?.released) rows.push({ label: BUDGET.releasedLabel, value: BUDGET.releasedLine(digest.released) });
  return rows;
}
// C12 end

// E4a: the app's browser pages beside the budget (E4a execution document, Design §12; Decision Log 5): renderer
// processes of the app's own, which the engine budget does not count and never releases. The word cut: no row while no
// page is loaded (T540), and that they stand outside the budget is the tooltip (T539, P162).
export function browserTabsRow({ loaded, memoryKiB }: SessionInfoInput['browserTabs']): InfoRow | null {
  if (loaded === 0) return null;
  return { label: BROWSER_COPY.sessionInfoLabel, value: BROWSER_COPY.sessionInfo(loaded, memoryKiB === null ? null : Math.round(memoryKiB / 1024)), tip: BROWSER_COPY.sessionInfoSource };
}

// W7: who holds the session, read through the same derivation as the glyph and the tab (§5.7).
// P5 O9 M5: `bridged`, MAWS drives the foreign holder through its bridge, which the note says in place of read-only.
export function heldByRow(record: SessionRecord, { bridged = false }: { bridged?: boolean } = {}): InfoRow {
  const contest = contestLine(record);
  if (contest !== null) return { label: INFO.heldBy, value: INFO.contested(contest), note: INFO.contestedNote };
  const foreign = holderLine(record);
  if (foreign !== null) return { label: INFO.heldBy, value: foreign, note: bridged ? INFO.bridged : INFO.readOnly };
  return { label: INFO.heldBy, value: record.holder.kind === 'self' ? INFO.heldByMaws : INFO.heldByNone };
}

// P5 O9 M5 (the owner's Q2): every control a session driven through its bridge can't reach here, with its reason, in
// the port's order (CONTROL_KEYS); null when it reaches them all. An idle turn is no gap: `interrupt` closed for that
// alone is left out.
export function drivenSection(capability: (key: ControlKey) => Capability): InfoSection | null {
  const rows = CONTROL_KEYS.flatMap((key) => {
    const given = capability(key);
    if (given.available || (key === 'interrupt' && given.reason === LANE_A_WORDS.idle)) return [];
    return [{ label: INFO.control[key], value: given.reason }];
  });
  return rows.length === 0 ? null : { title: INFO.unavailableTitle, rows };
}

// P2-A start (2026-10-09; X17): a row from one observed fact, when it was reported its tooltip (the word cut, T253); `—`
// for an unknown one (P174: never a record's default) and while the facts are being read
function observedRow<T>(label: string, observed: NonNullable<SessionInfoInput['observed']>, fact: (facts: ObservedFactsAnswer) => Fact<T>, value: (v: T) => string, now: number): InfoRow {
  const known = observed.facts ? fact(observed.facts) : null;
  if (known) return { label, value: value(known.value), tip: FRESHNESS.lastObserved(known.at, now) };
  return { label, value: NONE };
}
// A session MAWS never ran, at rest: what is known of it is its transcript's. The rows of a process, a gateway, rules and
// tools name what no terminal reports, so they are left out. What a transcript can say and this one does not stays, and
// is named with why (`unknown.ts`).
const neverRunHere = ({ status, observed }: SessionInfoInput): boolean => status === null && !!observed?.facts && observed.facts.launches.length === 0;
const TOLD_BY_TRANSCRIPT: readonly string[] = [INFO.main, INFO.effort, INFO.outputStyle, INFO.mode];
const told = (section: InfoSection): InfoSection => ({ ...section, rows: section.rows.filter((row) => row.value !== NONE || TOLD_BY_TRANSCRIPT.includes(row.label)) });
const known = (section: InfoSection): InfoSection => ({ ...section, rows: section.rows.filter((row) => row.value !== NONE) });

// The row of what a driven session's bridge has not said yet, from its transcript; null where that says nothing. An
// earlier MAWS run's facts never stand in for a terminal's.
type Observed = SessionInfoInput['observed'];
function transcriptRow<T>(label: string, observed: Observed, fact: (facts: ObservedFactsAnswer) => Fact<T>, value: (v: T) => string, now: number): InfoRow | null {
  return observed?.facts && fact(observed.facts)?.launchId === TRANSCRIPT_LAUNCH ? observedRow(label, observed, fact, value, now) : null;
}
// P2-A end

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, A4 and §H): the set of MAWS's tools a session MAWS
// is running is served. The question sheet's C7 (the flip; docs/doperpowers/specs/2026-11-23-question-sheet-design.md):
// the launch's own, as its engine host says it, since a resume whose sheet holds questions, and under the flip (held,
// 2026-12-23) every launch, is served the engine's question tool while the record keeps the set the session started with
// (D1). An older host's status says none, and the record's stands in, absent meaning the full set.
// With no engine status the session may be one MAWS never launched, whose record holds no set and which has no `maws`
// tools; no row guesses for it.
export function mawsToolsRows(record: SessionRecord, status: EngineSessionStatus | null): InfoRow[] {
  if (status === null) return [];
  const set = status.mawsTools ?? record.mawsTools ?? FULL_MAWS_TOOL_SET;
  const on = (Object.keys(MAWS_TOOLS.groups) as (keyof typeof MAWS_TOOLS.groups)[]).filter((group) => set[group]);
  return [
    { label: INFO.mawsTools, value: on.length === 0 ? INFO.mawsToolsNone : on.map((group) => MAWS_TOOLS.groups[group].word).join(', ') },
    { label: INFO.questionTool, value: MAWS_TOOLS.questionTools[set.question] },
  ];
}

function engineSection(input: SessionInfoInput): InfoSection {
  const { record, status, digest, budget, browserTabs, observed, now, driven } = input; // C12: digest, budget; E4a: browserTabs; P2-A: observed, now
  const version = status?.engineVersion ?? record.engineVersion;
  const written = transcriptRow(INFO.version, observed, (f) => f.engineVersion, (v) => v, now); // later than any the record holds
  // a terminal's process is none of MAWS's: no binary it spawned, no memory it measures or budgets, no plugins it loaded
  if (driven || neverRunHere(input))
    return {
      title: INFO.sections.engine,
      rows: [...(written ? [written] : version ? [{ label: INFO.version, value: version }] : []), { label: INFO.sessionId, value: record.engineSessionId ?? NONE }, heldByRow(record, { bridged: !!driven })],
    };
  const tree = status?.memory.treeRssKiB ?? null;
  const tabs = browserTabsRow(browserTabs); // E4a
  return {
    title: INFO.sections.engine,
    rows: [
      // W13: the session's own version (its init frame's, else the probe's at spawn, else the record's) and the binary it
      // was spawned from (the spawn row's), never today's setting
      written ?? { label: INFO.version, value: version ?? NONE },
      ...(observed ? [observedRow(INFO.plugins, observed, (f) => f.plugins, (p) => INFO.pluginsLoaded(p.plugins.length), now)] : []), // P2-A
      { label: INFO.binary, value: status ? homeAbbreviated(status.bin) : NONE },
      ...mawsToolsRows(record, status), // board ticket 421
      { label: INFO.sessionId, value: record.engineSessionId ?? NONE },
      heldByRow(record), // W7
      { label: INFO.processTree, value: tree === null ? NONE : INFO.tree(mb(tree), status?.memory.rssKiB == null ? null : mb(status.memory.rssKiB)) },
      ...budgetRows(budget, digest), // C12
      ...(tabs ? [tabs] : []), // E4a
    ],
  };
}

function modelSection(input: SessionInfoInput): InfoSection {
  if (input.observed) return observedModelSection(input, input.observed); // P2-A
  const { record, status, models, held } = input;
  const model = status?.model ?? record.model;
  const effort = status ? status.effort : record.effort;
  // A model asked for and not yet reported running, by the composer chip's and the selector's rule (`modelAsk`) over
  // the request this renderer holds (an explicit Default, a choice the session is starting for): the model asked for,
  // pending in the model widget's words; explicit Default names what the catalogue's `default` row runs. Without the
  // catalogue an alias cannot be matched to its resolved id, so a request this renderer does not hold reads confirmed
  // and the resolved one shows (a set_model from this app always listed the catalogue first).
  const catalogue: readonly NamingRow[] = models && models.length > 0 ? models : (input.modelNames ?? []); // the chip's rule (frame/bindings.ts)
  const ask = status === null ? null : modelAsk(held ?? undefined, status.model, catalogue);
  const pending = ask !== null && ask.pending;
  const id = ask !== null && ask.pending ? (ask.asked ?? catalogue.find((r) => r.value === DEFAULT_ROW)?.resolvedModel ?? DEFAULT_ROW) : (model.resolved ?? model.requested);
  // UX wave U4a (decision 19): the chip's name for it ("Opus 5.5 High", Fast while the status says fast mode is on), the
  // raw id as its tooltip; an id the name cannot be read from (`default` with no catalogue) as it is. A model still
  // setting says so at rest: since the word cut's C39 that is a state ("setting…"), no longer the note T253 moved.
  const named = modelName(id, catalogue, { effort, fast: status?.fastMode.state === 'on' });
  const rows: InfoRow[] = [
    { label: INFO.main, value: named?.text ?? id ?? NONE, ...(id !== null && { tip: id }), note: pending ? MODEL.pending : undefined },
    subagentsRow(status),
  ];
  const overrides = Object.entries(status?.modelOverrides ?? {});
  if (overrides.length > 0) rows.push({ label: INFO.overrides, value: overrides.map(([k, v]) => `${k} → ${v}`).join('; '), tip: INFO.passedThrough });
  return { title: INFO.sections.model, rows };
}

const subagentsRow = (status: EngineSessionStatus | null): InfoRow =>
  status?.subagentModel ? { label: INFO.subagents, value: status.subagentModel, tip: INFO.subagentChosen } : { label: INFO.subagents, value: status ? INFO.subagentsInherit : NONE };

const effortWords = (effort: string): string => (EFFORT_WORDS as Record<string, string>)[effort] ?? effort;

// A session driven through its terminal's bridge: the model and effort its chip names, never an earlier MAWS run's; until
// the bridge has said a model, the transcript's last.
function drivenModelRows(driven: Pick<SessionControls, 'bindings'>, observed: Observed, now: number): InfoRow[] {
  const { name } = driven.bindings().model;
  if (name) return [{ label: INFO.main, value: name.name }, ...given(INFO.effort, name.effort ?? null)];
  const main = transcriptRow(INFO.main, observed, (f) => f.model, (id) => modelName(id, [])?.name ?? id, now);
  const effort = transcriptRow(INFO.effort, observed, (f) => f.effort, effortWords, now);
  return [main, effort].filter((row) => row !== null);
}

const given = (label: string, value: string | null): InfoRow[] => (value === null ? [] : [{ label, value }]);
const recordedCostRow = (totalUsd: number | null): InfoRow[] => (totalUsd === null ? [] : [{ label: INFO.cost, value: usd(totalUsd), tip: INFO.costRecorded }]);

// The sections of a session driven through its terminal's bridge, from what that session says of itself: the model and
// effort its chip names, the mode it reported, and the facts its bridge reads. A row whose fact the bridge did not give is
// left out; nothing an earlier MAWS run of the session left behind stands in for it, only its transcript (`observed`, and
// `recordedUsd`, its last total).
export function terminalSections(driven: Pick<SessionControls, 'bindings'>, now: number, facts: TerminalFacts | null, observed?: Observed, recordedUsd: number | null = null): InfoSection[] {
  const { rules, hooks, servers, costUsd, outputStyle } = facts ?? { rules: null, hooks: null, servers: null, costUsd: null, outputStyle: null };
  const connected = servers?.filter((s) => s.status === 'connected').map((s) => s.name) ?? [];
  return [
    { title: INFO.sections.model, rows: [...drivenModelRows(driven, observed, now), ...given(INFO.outputStyle, outputStyle)] },
    { title: INFO.sections.permissions, rows: [drivenModeRow(driven, now, observed), ...given(INFO.rules, rules && INFO.settingsRules(rules.allow, rules.ask, rules.deny))] },
    { title: INFO.sections.usage, rows: costUsd === null ? recordedCostRow(recordedUsd) : given(INFO.cost, usd(costUsd)) },
    {
      title: INFO.sections.hooks,
      rows: [...given(INFO.hooks, hooks === null ? null : INFO.settingsHooks(hooks)), ...given(INFO.mcp, servers && [INFO.mcpConnected(connected.length), connected.join(', ')].filter(Boolean).join(' · '))],
    },
  ].filter((section) => section.rows.length > 0);
}

// P2-A (X17): with no live process, the model, the effort and the output style the engine last reported, each with its
// own age (they are reported at different moments)
function observedModelSection({ status, now, models, modelNames }: SessionInfoInput, observed: NonNullable<SessionInfoInput['observed']>): InfoSection {
  const id = observed.facts?.model?.value ?? null;
  const named = modelName(id, models && models.length > 0 ? models : (modelNames ?? []));
  const row = observedRow(INFO.main, observed, (f) => f.model, (model) => named?.name ?? model, now);
  const main = id === null ? row : { ...row, tip: `${id} · ${row.tip}` };
  return {
    title: INFO.sections.model,
    rows: [
      main,
      observedRow(INFO.effort, observed, (f) => f.effort, effortWords, now),
      subagentsRow(status),
      observedRow(INFO.outputStyle, observed, (f) => f.outputStyle, (style) => style, now),
    ],
  };
}

function gatewaySection({ status, facts, directLogin, reads }: SessionInfoInput): InfoSection {
  const login = (reads.status && directLoginOf(reads.status)) ?? directLogin;
  const rows: InfoRow[] = [];
  let route: InfoRow;
  // P5 O7 M9: the machine's own route says what the machine reached (the routing facts' line), never unverified or a
  // mismatch; the login's organization is the one get_status named for it
  const observed = status?.gateway.observed ?? null;
  const machineLogin = observed?.kind === 'login' ? { login: observed.login ?? '', email: login?.email ?? null, organization: observed.organization ?? login?.organization ?? null } : null;
  if (!status || facts.machine) route = { label: INFO.route, value: facts.line };
  else if (status.gateway.verified === 'routed') route = { label: INFO.route, value: INFO.routed(status.gateway.baseUrl ?? NONE) };
  else if (status.gateway.verified === 'direct') route = { label: INFO.route, value: login ? INFO.directLogin(login.login) : INFO.direct };
  else route = { label: INFO.route, value: INFO.unverified, ...(status.gateway.verified === 'mismatch' && { note: INFO.mismatch(status.gateway.mode) }) }; // T258: no note until checked
  // W2: the switch the usage popover's footer offered, or why there is none (held elsewhere, archived)
  const note = [route.note, facts.refusal].filter((n): n is string => typeof n === 'string').join(' · ');
  rows.push({ ...route, note: note || undefined, ...(facts.targets.length > 0 ? { action: 'route' as const, targets: facts.targets } : {}) });
  const direct = facts.route === 'direct'; // P5 O7 M9: the routing facts' route is what the session was observed reaching
  const named = facts.machine ? (machineLogin ?? (observed === null ? null : login)) : login; // a host the machine names has no login
  if (direct) {
    if (named?.organization) rows.push({ label: INFO.organization, value: named.organization });
    if (named?.email) rows.push({ label: INFO.email, value: named.email });
  } else {
    rows.push({ label: INFO.account, value: facts.account?.email ?? (status ? INFO.noAccount : NONE), note: facts.account ? (facts.account.why === 'pinned' ? INFO.pinnedHere : INFO.routingNow) : undefined });
  }
  // MAWS sets ENABLE_TOOL_SEARCH only on the routes it injects; on the machine's own, the machine's settings decide
  const toolSearch = facts.machine ? MACHINE_ROUTE.toolSearch : direct ? INFO.toolSearchOff : INFO.toolSearchOn;
  rows.push({ label: INFO.toolSearch, value: status || facts.route !== 'unknown' ? toolSearch : NONE });
  return { title: INFO.sections.gateway, rows };
}

// The Mode row. P2-A: with no live process, the effective mode the engine last reported (an old one never confirms a
// requested one). P5 O9: a terminal session driven through its bridge names the mode it reported and how long ago
// (sminos 1.27.14), as its chip does, and none while it has reported none; an observation from an earlier MAWS run, or
// the record's default, would be a guess.
export function modeRow({ record, status, observed, now, driven }: Pick<SessionInfoInput, 'record' | 'status' | 'observed' | 'now' | 'driven'>): InfoRow {
  if (driven) return drivenModeRow(driven, now, observed);
  if (observed) return observedRow(INFO.mode, observed, (f) => f.mode, (m) => PERMISSION_MODE_LABELS[m], now);
  const mode = status?.permissionMode ?? record.permissionMode;
  return { label: INFO.mode, value: PERMISSION_MODE_LABELS[mode.effective], tip: INFO.effectiveNote, ...(mode.refusal && { note: MODE_REFUSAL_WORDS[mode.refusal] }) }; // a refusal stays at rest
}

// A driven session's Mode row, from its chip's binding: the mode as the session reported it, with how long ago; while it
// has reported none, the last its transcript holds.
export function drivenModeRow(driven: Pick<SessionControls, 'bindings'>, now: number, observed?: Observed): InfoRow {
  const { value, reportedAt } = driven.bindings().mode;
  const written = value === null || reportedAt === undefined ? transcriptRow(INFO.mode, observed, (f) => f.mode, (m) => PERMISSION_MODE_LABELS[m], now) : null;
  if (written) return written;
  if (value === null || reportedAt === undefined) return { label: INFO.mode, value: LANE_A_WORDS.modeNotReported, note: LANE_A_WORDS.mode };
  return { label: INFO.mode, value: PERMISSION_MODE_LABELS[value], note: modeReported(reportedAt, now) };
}

function permissionsSection(input: SessionInfoInput): InfoSection {
  const { status, lane, reads } = input;
  const grants = status?.grants.length ?? 0;
  const rules = reads.rules?.state.rules;
  const count = (behavior: string) => rules?.filter((r) => r.behavior === behavior).length ?? 0;
  const laneValue = lane ? lane.short : NONE;
  return {
    title: INFO.sections.permissions,
    rows: [
      modeRow(input),
      { label: INFO.lane, value: laneValue, ...(lane !== null && lane.short !== lane.sentence && { tip: lane.sentence }), note: lane?.reviews ? LANE.reviews(lane.reviews.evaluated, lane.reviews.flagged) : undefined },
      { label: INFO.rules, value: rules ? INFO.ruleCounts(count('allow'), count('ask'), count('deny'), grants) : status ? INFO.grantsOnly(grants) : NONE, action: 'permissions' },
    ],
  };
}

// The word cut (P176): the context and the usage windows are the context ring's and the usage displays' (the status
// line's popover's figures), not repeated here; the pace, which only this panel shows since the status line went, and
// the cost stay.
function usageSection({ status, digest, windows, now }: SessionInfoInput): InfoSection {
  // W2: the pace the usage popover's footer gave a routed session, when a window runs out before it resets
  const pace = windows.source === 'direct' || !windows.windows ? [] : [paceLine(windows.windows.sevenDay, 'weekly', now), paceLine(windows.windows.fiveHour, 'fiveHour', now)].filter((l) => l !== null);
  return {
    title: INFO.sections.usage,
    rows: [
      ...(pace.length > 0 ? [{ label: INFO.pace, value: pace.join(' · ') }] : []),
      ...(status === null && digest?.cost ? recordedCostRow(digest.cost.totalUsd) : [{ label: INFO.cost, value: digest?.cost ? INFO.costLine(usd(digest.cost.totalUsd), usd(digest.cost.sinceSeenUsd)) : NONE }]),
    ],
  };
}

function hooksSection({ status, reads }: SessionInfoInput): InfoSection {
  const hooks = reads.hooks?.hooks.map((h) => (h as { source?: unknown }).source).filter((s): s is string => typeof s === 'string');
  const plugin = hooks?.filter((s) => /plugin/i.test(s)).length ?? 0;
  let mcp: string;
  if (reads.mcp) {
    const servers = presentMcp(reads.mcp).servers;
    const connected = servers.filter((s) => s.status === 'connected');
    const failed = servers.filter((s) => s.status === 'failed');
    const named = connected.map((s) => (s.transport ? `${s.name} (${s.transport.split(' · ')[0]})` : s.name));
    mcp = [INFO.mcpConnected(connected.length) + (named.length ? ` · ${named.join(', ')}` : ''), ...failed.map((s) => INFO.failed(s.name, s.error))].join(' · ');
  } else if (status && status.mcpServers.length > 0) {
    mcp = INFO.mcpConnected(status.mcpServers.filter((s) => s.status === 'connected').length);
  } else mcp = NONE; // an empty list may be one not reported yet
  return {
    title: INFO.sections.hooks,
    rows: [
      { label: INFO.hooks, value: hooks ? INFO.hookCounts(hooks.length - plugin, plugin) : NONE },
      { label: INFO.mcp, value: mcp },
    ],
  };
}

export function sessionInfoSections(input: SessionInfoInput): InfoSection[] {
  if (input.driven) {
    const { driven } = input;
    const unavailable = drivenSection((key) => driven.capability(key)); // P5 O9 M5
    const [model, ...rest] = terminalSections(driven, input.now, input.terminal ?? null, input.observed, input.digest?.cost?.totalUsd ?? null);
    return [engineSection(input), ...(unavailable ? [unavailable] : []), model!, known(gatewaySection(input)), ...rest];
  }
  const sections = [engineSection(input), modelSection(input), gatewaySection(input), permissionsSection(input), usageSection(input), hooksSection(input)];
  return neverRunHere(input) ? sections.map(told).filter((section) => section.rows.length > 0) : sections;
}
