// Lane A behind the controls port (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §C and §D): a
// session a terminal or a `--bg` job holds, driven through its sminos bridge by main's lane A driver (`laneA.*`). Every
// control's capability is drawn from the session's capability list (its `LaneAState`: the bridge's ops, its
// `capabilities.controls` and the turn), never from its lane; each gap is closed in place with its reason, in MAWS's
// words where the owner's Q2 gives them and the bridge's sentence otherwise. Each method reaches its `laneA.*` command and
// maps the answer into the port's (lane B's) types: a refusal and an unknown outcome as `{ok: false}` with
// `issues: {refusal}` or `issues: {unknown}`, never a new `IpcError` code.
//
// - Send is the bridge's `deliver` in either turn state (main's delivery lane); a `/` text goes by its slash route, run
//   through `laneA.command` when the bridge's catalog says it runs, refused with the route's reason otherwise. A send
//   whose fate `laneA.send` could not name is `unconfirmed`: its line says where it is (RW6, `../../intents/`).
// - M7: a send's image and document blocks go first, as `laneA.media`'s files under the composer's names (main saves them
//   and hands them to the bridge's `media` op), its text after them as the words; the upload's states are followed into
//   the composer's upload strip (`lane-a/uploads.ts`). Nothing goes unless all of it can: the count, a `/` text, media's
//   capability and the words' are checked first.
// - The model chip lists the machine's models as a session MAWS runs there would (`modelRows`), each by the name the
//   bridge's `model` op takes it by, and the five efforts, names the bridge's override when set and otherwise the model and
//   effort the session's latest request ran on, and sends only what changed. The mode and the directories are closed: no bridge op sets them. The
//   mode chip names the mode the session last reported and when (`state.mode`: sminos 1.27.14's heartbeat and status
//   read, which main keeps only from such a bridge), and no mode while none is reported.
// - The palette lists the bridge's catalog and opens only the widgets a lane A read or op backs (the model selector,
//   compact, the context window, MCP, the side question).
// - M6: a card's answer is closed with its reason where §D can't carry it, and every answer once the request is the
//   terminal's alone (a background request past its window, or one the bridge refused as `terminalOnly`); a late
//   answer keeps the settlement it was told (`noteLaneASettlement`), so the card says who won the race.
// - M9: a session on another machine (`remote`) takes the same port over main's remote adapter. Its gaps are closed in
//   place (the owner's Q2): some are lifted by its endpoint's capabilities (subagent rows, terminal media).
//   While its link can't act from this device (`state.link.reason`), every control is closed with that
//   reason; while a control's act is on its way (`state.acts`), that control is closed with the act's progress, and opens
//   again at its outcome, a refusal showing where the control answers.
// - RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md): a Stop and an answer act on what is on screen. Both
//   are bound here, in the press itself, before anything is awaited: a Stop to the launch and the running main turn the
//   state shows (none running: nothing is sent), an answer to the request its card drew (`laneARequestId`), refused as
//   changed when the state lists another under its id. Main holds each to it again before it acts.
// - Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): while the session moves to its
//   successor (`state.moving`), its send is open, the words waiting in the successor's lane in main, and every other
//   control, a `/` command included, is closed with the state's reason.
import type { Catalog } from 'desk-hub/protocol';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandName, CommandResult, IpcError, MawsBridge } from '@shared/ipc/schema';
import { HOST_GONE, ipcError } from '@shared/ipc/errors';
import { failureWords } from '@shared/ipc/remote-unavailable'; // RW6
import { AGENT_SCOPE_CAPABILITY, TERMINAL_MEDIA_CAPABILITY, type ControlResult, type LaneAAct, type LaneAAnswerOutput, type LaneARaised, type LaneAState } from '@shared/ipc/schema/lane-a';
import type { RemoteView } from '@shared/ipc/schema/remote';
import { laneARequestId } from '@shared/lane-a/attention-entry'; // RW6
import { NO_TURN, presentedAnswerOf, relaysDismiss, REQUEST_CHANGED_WORDS, STOPS_ANY, TURN_CONTROL } from '@shared/lane-a/presented';
import { answersClosed, endedWords, isStopped } from '@shared/machine/view-words';
import { bareModel, claudeName, DEFAULT_ROW, modelName, NO_MODEL, rowFor, shortAlias, titleOf } from '@shared/sessions/model-label';
import { workingBranch, workingFolder } from '@shared/sessions/working-folder';
import { IMAGE_BYTE_TYPES } from '../../composer/editor/paste';
import type { HookResult, ModelInfo } from '../../composer/setup-intent';
import type { FrameBindings } from '../../composer/frame/bindings';
import { mayHaveArrivedHere, postMessage, sendErrorWords, type HumanPromptResult } from '../../composer/submit/send-human-prompt';
import { STOPPED_COMMAND, UNKNOWN_MEDIA, wordsAfterFiles } from '@shared/intent/words';
import type { Press } from '../../intents/press'; // RW6
import { TERMINAL_KEEPS_NO_QUEUE } from '../../composer/submit/submit-state'; // UX wave U4a
import { WIDGET_COMMANDS } from '../../composer/mentions/widgets';
import { commandRoute, slashItems } from '../../lane-a/conversation/catalog';
import { announceCommand } from '../../lane-a/outcomes';
import { followUpload } from '../../lane-a/uploads';
import { watchLaneA } from '../../lane-a/watches';
import { branchLabel, type GitBranchAnswer } from '../../sessions/branch-label';
import { canTakeOver } from '../../sessions/holder-custody'; // not record-ops: its imports reach the terminal stack
import type { SessionCatalog } from '../../stores/catalog';
import { laneAModelsOf, noteLaneASettlement, toldOf, useLaneA, type RaiseOf } from '../../stores/lane-a';
import { READER } from '../../sessions/share/copy';
import { learnReaderGrade, whomToAsk } from '../../sessions/share/reader';
import { pastWindow, RACE } from '../../lane-a/race';
import { MODE_OPTIONS } from '../../statusline/mode-menu';
import { UNBOUND_ANSWER, type Capability, type ControlKey, type SessionControls } from './types';

// The words MAWS says for lane A's gaps (the owner's Q2, built as recommended).
export const LANE_A_WORDS = {
  noBridge: 'This session has no bridge MAWS can drive',
  idle: 'Nothing is running in this session',
  mode: "A terminal session's mode is changed in the terminal",
  // no mode reported yet, or a bridge older than sminos 1.27.14 (the O9 sitting): the chip and Session info name none
  modeNotReported: 'Not reported by the terminal session',
  modeUnreported: 'Not reported by the terminal session: its mode is changed in the terminal',
  rewind: 'Rewind is a terminal panel: use /rewind there',
  queue: 'The terminal keeps its own queue',
  elicitation: 'Answer this form in the terminal',
  directories: 'Add a directory in the terminal',
  location: 'Where the terminal runs this session',
  reopen: 'The session is live in the terminal',
  takeOver: 'Only an interactive terminal or a named background job can be taken over',
  tooManyFiles: 'A terminal session takes at most 4 images or PDFs in one message',
  commandWithFiles: 'A command goes without images or PDFs: send them as a message',
  longCaption: 'The text is too long for a remote terminal. Send it in shorter messages.',
  unknownMedia: UNKNOWN_MEDIA,
  wordsAfterFiles,
  wordsAfterFilesUnknown: 'The images or PDFs went, and the words may have too: check the transcript before sending them again',
  otherContent: 'A terminal session takes words, images and PDFs only',
  widget: 'Not available for a terminal session',
  catalog: 'The command catalog has not arrived yet',
  unknownCommand: 'The command may have run: check the transcript before running it again',
  unknownAsk: 'It may have been asked: its answer shows here if it was',
  unknownAnswer: 'The answer may have been taken: the card settles if it was',
  // A question may be dismissed locally but not by the uplink on an older machine.
  dismiss: 'Dismiss it in the terminal',
  remoteDismiss: (machine: string) => `Dismiss it in the terminal on ${machine}`,
  // UX wave U1a §F: the bridge carries a plan's allow and deny, never a mode, so its card offers none
  planMode: 'The mode after a plan is chosen in the terminal',
  unknown: 'It may have run: the transcript shows it if it did',
  unknownStop: (who: string) => `${who} can’t say whether it stopped`, // RW6
  // M9: a session on another machine (Q2's words where it gives them). 2026-11-06: a subagent's own transcript crosses
  // from a machine whose endpoint lists `rl2.agent-scope`; an older one is named to update
  remoteSubagentRows: (machine: string) => `${machine} can’t send a subagent’s own transcript to this Mac yet; update MAWS on ${machine}`,
  // the remote drill-in's words where the machine gives nothing of the agent's transcript (2026-11-06); the word cut
  // (C133): three states in a person's words, a refusal it asks again after read as the read it is
  agentReading: (machine: string) => `Reading from ${machine}…`,
  agentNoRows: 'Nothing from this agent yet',
  // an older page the link could not carry (fix wave 2): the reason main gave, and a way to ask again
  olderFailed: (reason: string) => `Older messages didn’t load: ${reason}`,
  retry: 'Retry',
  remoteStopTask: 'A background shell on another machine is stopped there',
  remoteTakeOver: 'A session on another machine is taken over on that machine',
  remoteReopen: 'Reopening a session on another machine isn’t offered yet',
  remoteMedia: (machine: string) => `Update MAWS on ${machine} to attach images or PDFs`,
  checkingMedia: (machine: string) => `Checking whether ${machine} takes attachments…`,
  // a control's act on its way to the session's machine (`state.acts`), by its progress; RW6: its endpoint's `accepted`
  // says nothing of the terminal, and `unknown` is the machine being asked
  progress: (progress: LaneAAct['progress'], machine: string): string =>
    ({ waiting: `Waiting to reach ${machine}`, sent: `Sent to ${machine}`, accepted: `Sent to ${machine}, waiting for its answer`, unknown: `Checking whether ${machine} got this…` })[progress],
};

// What the machine is called in a route's reason (`<machine>`): a local session's is this Mac, a remote one's its name.
const HERE = 'this Mac';
// M9: the gaps of a session on another machine, closed whatever its bridge says (Interfaces §C's "remote never").
// 2026-11-06: `subagent-rows` is the machine's endpoint's to lift (`rl2.agent-scope`), so it is no longer among them.
const REMOTE_GAPS: Partial<Record<ControlKey, string>> = {
  'stop-task': LANE_A_WORDS.remoteStopTask,
  'take-over': LANE_A_WORDS.remoteTakeOver,
  reopen: LANE_A_WORDS.remoteReopen,
};
// M9: the act a control makes (`LaneAAct.control`, its RPC): MCP's verbs go as `/mcp` commands.
const ACT_OF: Partial<Record<ControlKey, { control: string; target?: string }>> = {
  media: { control: 'media' },
  interrupt: { control: 'interrupt' },
  model: { control: 'model' },
  command: { control: 'command' },
  btw: { control: 'btw' },
  compact: { control: 'compact' },
  'stop-agent': { control: 'stop-agent' },
  tell: { control: 'tell' },
  'mcp.enable': { control: 'command', target: 'mcp' },
  'mcp.disable': { control: 'command', target: 'mcp' },
  'mcp.reconnect': { control: 'command', target: 'mcp' },
};
type BridgeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'; // the bridge's efforts (`model` op)
// The widgets a lane A read or op backs in O9 (M5): the model selector's three names, compact, MCP, the side question and
// the context window (the engine's reading through the bridge);
// and MAWS's own three acts on where a session is listed, which ask nothing of the terminal.
const BACKED_WIDGETS = new Set(['model', 'effort', 'fast', 'compact', 'context', 'mcp', 'btw', 'complete', 'snooze', 'archive']);
const OP_OF: Partial<Record<ControlKey, string>> = { send: 'deliver', interrupt: 'interrupt', command: 'command', 'stop-task': 'stop' };
const CONTROLLED = new Set<ControlKey>(['decide', 'decide.scope', 'decide.interrupt', 'decide.addDirectory', 'model', 'btw', 'compact', 'mcp.enable', 'mcp.disable', 'mcp.reconnect', 'stop-agent', 'tell', 'media', 'forget', 'rewind-files', 'elicitation.answer']);
// A gap MAWS words itself, whatever the bridge says (Q2).
const OWN_WORDS: Partial<Record<ControlKey, string>> = { mode: LANE_A_WORDS.mode, queue: LANE_A_WORDS.queue, rewind: LANE_A_WORDS.rewind, 'elicitation.answer': LANE_A_WORDS.elicitation, reopen: LANE_A_WORDS.reopen };

const AVAILABLE: Capability = { available: true };
export const closed = (reason: string): Capability => ({ available: false, reason });
// The bridge's sentence as MAWS shows one: its first letter capitalised.
const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const notInSminos = (state: LaneAState) => `Not in sminos ${state.sminos ?? 'on this machine'}`;

export const failed = (message: string, issues: Record<string, string>): { ok: false; error: IpcError } => ({ ok: false, error: ipcError('internal', message, issues) });
// RW6: the services answering nothing in time is no refusal: it may have run
const transport = (error: Pick<IpcError, 'message'> & Partial<IpcError>): ControlResult => ((error.issues as { unknown?: unknown } | null | undefined)?.unknown === HOST_GONE ? { state: 'unknown', why: 'gone' } : error.code === 'timeout' ? { state: 'unknown', why: 'timeout' } : { state: 'refused', code: 'transport', message: error.message });

// One `laneA.*` control's answer as a ControlResult: the transport's failure refused with its words.
async function control(call: Promise<CommandResult<CommandName>>): Promise<ControlResult> {
  const result = await call;
  return result.ok ? (result.value as ControlResult) : transport(result.error);
}

// Once a file has gone on its own, a lost or unreadable answer leaves the whole message in doubt.
// A refusal here would leave it in the box as though nothing had reached the terminal.
async function mediaResult(call: Promise<CommandResult<'laneA.media'>>): Promise<ControlResult> {
  try {
    const result = await call;
    if (result.ok) return result.value;
    if (result.error.code !== 'invalid_output' && (result.error.issues as { unknown?: unknown } | undefined)?.unknown === undefined) return transport(result.error);
  } catch {
    // The IPC channel went away without answering.
  }
  return { state: 'unknown', why: 'gone' };
}

// The route a palette row of the bridge's catalog offers: its argument form when that runs (`/mcp`, `/rename`), else the
// bare one.
const offered = (entry: Catalog['commands'][number]) => (entry.withArgs && (entry.withArgs.class === 'run' || entry.withArgs.class === 'run-prompt') ? entry.withArgs : entry.route);

// What the bridge's `model` op takes (sminos's `chooseModel`): one of these four family aliases where the session's own
// `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` maps it, refused where none does; anything else as the id it sends on the wire. So a
// composite alias the catalog lists (`best`, `opusplan`, `sonnet[1m]`) would reach the API as a model of that name, and
// none is offered.
const FAMILIES = new Set(['opus', 'sonnet', 'haiku', 'fable']);
const LONG = /\[1m\]$/i;
// The id a row runs, with the context tag a setting asks for, which the engine reports only in the row's description.
const MAPPED_ID = /^Custom \w+ model \((\S+)\)$/;
function idOf(row: ModelInfo): string | null {
  const id = row.resolvedModel ?? null;
  const mapped = MAPPED_ID.exec(row.description ?? '')?.[1];
  return mapped !== undefined && (id === null || bareModel(mapped) === bareModel(id)) ? mapped : id;
}

// The models a terminal session's menu lists: those its machine lists for a session MAWS runs there (`machine`, the same
// names, order and groups, the person's gateway models and custom option among them), each by the name the bridge takes
// it by. Where the terminal says what an alias runs, that is what the row is and is named by, whatever version of the
// engine the list came from; an alias it does not map is chosen by the id the list gives it. With no list of the machine's
// (another machine's not read, none kept yet) the aliases the terminal maps are named from their ids. The model it runs is
// listed whether or not the list has it, so the menu always checks one; no name is listed twice.
export function modelRows(catalog: Catalog | null, machine: readonly ModelInfo[] | null, running: string | null = null): ModelInfo[] {
  const mapped = (alias: string): string | null => catalog?.models.aliases[alias]?.trim() || null;
  const nameOf = (id: string): string => {
    const row = machine?.find((r) => r.resolvedModel === id && r.value !== DEFAULT_ROW);
    return row ? titleOf(row) : (claudeName(id) ?? shortAlias(id));
  };
  const rows: ModelInfo[] = [];
  const add = (row: ModelInfo): void => {
    if (!rows.some((r) => r.value === row.value || r.displayName === row.displayName || (row.resolvedModel !== undefined && r.resolvedModel === row.resolvedModel))) rows.push(row);
  };
  // a row under what the terminal runs for it; `listed` the machine's, whose facts stand only for the same model
  const byId = (value: string, id: string, listed: ModelInfo | null): ModelInfo => {
    const same = listed !== null && listed.resolvedModel !== undefined && bareModel(listed.resolvedModel) === bareModel(id) ? listed : null;
    const from: ModelInfo = same ?? { value, displayName: nameOf(id), supportsEffort: true };
    const { effectiveWindow, ...facts } = from;
    const titled = facts.displayName !== '' && facts.displayName !== facts.value;
    return { ...facts, value, displayName: titled ? titleOf(from) : nameOf(id), resolvedModel: id, ...(effectiveWindow !== undefined && LONG.test(id) && { effectiveWindow }) };
  };
  if (machine !== null) {
    for (const row of machine) {
      if (row.value === DEFAULT_ROW) continue;
      const own = FAMILIES.has(row.value) ? mapped(row.value) : null;
      if (own !== null) add(byId(row.value, own, row));
      else if (FAMILIES.has(bareModel(row.value))) {
        const id = idOf(row);
        if (id !== null && !FAMILIES.has(bareModel(id))) add(byId(id, id, row));
      } else if (row.resolvedModel === row.value || /[-/.:]/.test(row.value)) add(row); // an id of its own; any other alias is none the op takes
    }
  } else {
    for (const alias of FAMILIES) {
      const id = mapped(alias);
      if (id !== null) add(byId(alias, id, null));
    }
    for (const option of catalog?.models.options ?? []) if (/[-/.:]/.test(option)) add(byId(option, option, null));
  }
  if (running !== null && rowRunning(rows, running) === undefined) rows.push(byId(running, running, null));
  return rows;
}

// The row of the model a terminal session runs: by its value or id, else by the id without its context tag, which one
// engine version reports and another leaves off.
export const rowRunning = (rows: readonly ModelInfo[], id: string | null): ModelInfo | undefined =>
  id === null ? undefined : (rowFor(rows, id) ?? rows.find((row) => bareModel(row.resolvedModel ?? row.value) === bareModel(id)));

type Block = { type: string; text?: unknown; source?: { type?: unknown; media_type?: unknown; data?: unknown } };
type MediaFile = { name: string; mediaType: string; data: string };

// A send's words and its files (M7): the text blocks joined, and each base64 image or document block as `laneA.media`
// takes it, named as the composer named it (`attachmentNames`, in the blocks' order), else by its kind and place. A name
// keeps the bridge's rule: no control character or line separator, at most 128 characters.
// Null: a block that is neither (no caller sends one), which nothing here may drop unsaid.
function partsOf(content: string | readonly Block[], names: readonly string[] = []): { text: string; files: MediaFile[] } | null {
  if (typeof content === 'string') return { text: content, files: [] };
  const files: MediaFile[] = [];
  for (const block of content) {
    if (block.type === 'text') continue;
    if ((block.type !== 'image' && block.type !== 'document') || block.source?.type !== 'base64') return null;
    const mediaType = String(block.source.media_type ?? '');
    if (block.type === 'image' ? !IMAGE_BYTE_TYPES.has(mediaType) : mediaType !== 'application/pdf') return null;
    const given = (names[files.length] ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '').slice(0, 128).trim();
    const name = given !== '' ? given : `${block.type}-${files.length + 1}.${mediaType === 'application/pdf' ? 'pdf' : (mediaType.split('/')[1] ?? 'bin').replace('jpeg', 'jpg')}`;
    files.push({ name, mediaType, data: String(block.source.data ?? '') });
  }
  return { text: content.filter((block) => block.type === 'text').map((block) => String(block.text ?? '')).join('\n'), files };
}
// Decision 10: the longest text a terminal session on another machine takes, in UTF-16 units (its endpoint's
// `SEND_TEXT_MAX`, src/endpoint/rl10/link.ts, which a test pins), checked here so its refusal is said in words.
export const REMOTE_TERMINAL_TEXT_MAX = 65_536;
export const FILES_MAX = 4; // the bridge's MEDIA_FILES_MAX (UX wave U5a: exported, a comment's room for screenshots)

// Whether lane A carries a card's answer on this request, and why not (Interfaces §D): the same rules main's driver
// applies before it posts (src/main/lane-a/decisions.ts), checked here before the option is offered. U1a §G: an
// asynchronous question's deny is the bridge's dismissal, never a permission denial.
export function laneAAnswerCapability(raised: LaneARaised | null, answer: RequestAnswer, controls: LaneAState['controls'], remote?: LaneAInputs['remote']): Capability {
  const control = (key: string, otherwise: string) => sentence(controls[key]?.reason ?? otherwise);
  const question = raised !== null && (raised.tool === 'AskUserQuestion' || raised.async === true);
  switch (answer.kind) {
    case 'dialog':
    case 'elicitation':
      return closed(LANE_A_WORDS.elicitation);
    case 'question':
      return Object.keys(answer.answers).length === 0 && raised?.async === true ? closed('An async question needs an answer') : AVAILABLE;
    case 'plan':
      if (answer.mode !== undefined) return closed(LANE_A_WORDS.planMode); // U1a §F
      return answer.outcome === 'clear_and_implement' ? closed('/clear runs in the terminal') : AVAILABLE;
    case 'permission': {
      if (question) return answer.decision === 'deny' && raised?.async === true ? dismissal(controls, remote, raised.appearance) : AVAILABLE;
      if (answer.decision === 'deny_and_stop') return closed(control('decide.interrupt', 'deny-and-interrupt is answered in the terminal'));
      if (answer.updatedInput !== undefined) return closed('An edited input is answered in the terminal');
      if (answer.decision === 'deny' || answer.scope === undefined || answer.scope === 'once') return AVAILABLE;
      if (controls['decide.scope']?.available !== true) return closed(control('decide.scope', 'a scoped allow is answered in the terminal'));
      const suggestions = raised?.suggestions ?? [];
      if (suggestions.length !== 1) return closed(`A scoped allow takes the request's one suggestion; this request offers ${suggestions.length === 0 ? 'none' : suggestions.length}`);
      const suggestion = suggestions[0] as { type?: unknown; destination?: unknown } | null;
      if (suggestion?.type !== 'addRules' && suggestion?.type !== 'addDirectories') return closed('A scoped allow takes a rule or a directory the engine suggested');
      if (answer.scope === 'local_settings' && suggestion.destination !== 'localSettings') return closed('Local settings only where the engine suggested them');
      return AVAILABLE;
    }
  }
}

/** What became of an answer, as the card's delivery reads it. `isAnother`: the request of that id is another by now, of which nobody's win is told; `of`: the raise it answered, where no state of the session says which that is. */
export function answered(appSessionId: AppSessionId, request: string, out: LaneAAnswerOutput, { isAnother = () => false, of }: { isAnother?: () => boolean; of?: RaiseOf } = {}): CommandResult<'session.answer'> {
  if (out.outcome === 'delivered') return { ok: true, value: { outcome: 'delivered' } };
  if (out.outcome === 'not_pending') {
    // M6: who won, as the bridge named it, for the card (a background request past its window: the terminal's)
    const settled = out.settled;
    if (settled === null && out.terminalOnly !== true) return failed(out.message, { refusal: 'not-pending' });
    if (!isAnother()) {
      noteLaneASettlement(appSessionId, request, { winner: settled?.winner ?? null, outcome: settled?.outcome ?? null, by: settled?.by ?? null, ...(out.terminalOnly === true && { terminalOnly: true }), ...(of !== undefined && { of: { launch: of.launch, appearance: of.appearance } }) });
    }
    return { ok: true, value: { outcome: 'not_pending' } };
  }
  return out.outcome === 'refused' ? failed(out.message, { refusal: out.code }) : failed(LANE_A_WORDS.unknownAnswer, { unknown: out.why });
}

function dismissal(controls: LaneAState['controls'], remote: LaneAInputs['remote'], appearance: string | undefined): Capability {
  if (remote !== undefined && !relaysDismiss(controls, remote.capabilities, appearance)) return closed(LANE_A_WORDS.remoteDismiss(remote.machine));
  const given = controls['decide.dismiss'];
  if (given?.available === true) return AVAILABLE;
  return closed(given?.reason === undefined ? LANE_A_WORDS.dismiss : sentence(given.reason));
}

export interface LaneAInputs {
  git?: GitBranchAnswer | null;
  appSessionId: AppSessionId;
  client: MawsBridge;
  // M9: the session runs on another machine, by its name; 2026-11-06: what its endpoint listed (MachineState's
  // `capabilities`), null while no channel says
  // RW4: what main knows of its view, which its waiting requests are answered from (null: not said yet)
  remote?: { machine: string; capabilities?: readonly string[] | null; view?: RemoteView | null };
}

export function laneAControls(state: LaneAState, record: SessionRecord | null, { appSessionId, client, remote, git }: LaneAInputs): SessionControls {
  const here = remote?.machine ?? HERE;
  // M9: this device can't act on the session now (its link down or refused, no grades yet), said by main
  // RW4: or nothing vouches any more for what this window shows of it, though another window's may stand
  const linkReason = state.link?.reason ?? (remote?.view != null && isStopped(remote.view) ? endedWords(remote.view, here) : null);
  const live = linkReason !== null ? sentence(linkReason) : state.bridge === 'live' ? null : sentence(state.reason ?? LANE_A_WORDS.noBridge);
  const unanswerable = remote?.view == null ? null : answersClosed(remote.view, here); // RW4: a request may have been answered elsewhere
  const moving = linkReason === null && state.moving === true; // board 940: its send alone is open, in `live`'s words for the rest
  // M9: a control's act still on its way, as its progress says it; null when none is
  const inFlight = (control: string, target?: string): Capability | null => {
    const act = state.acts?.find((a) => a.control === control && (target === undefined || a.target === target));
    return act === undefined ? null : closed(LANE_A_WORDS.progress(act.progress, here));
  };
  const catalogNow = (): Catalog | null => (useLaneA.getState().catalogs.get(appSessionId) as Catalog | undefined) ?? null;
  const stateNow = (): LaneAState => useLaneA.getState().states.get(appSessionId) ?? state;
  // The session's watch held across an op's call, so its `op` messages are kept even when an early end beats whoever
  // follows them (`followOp`); let go a tick after the answer, once the follower holds its own.
  const holdWatch = (): (() => void) => {
    const off = watchLaneA(appSessionId, () => {}, { client });
    return () => void setTimeout(off, 0);
  };

  function capability(key: ControlKey): Capability {
    const gap = remote === undefined ? undefined : REMOTE_GAPS[key]; // a remote gap first: its words name the machine
    if (gap !== undefined) return closed(gap);
    // a subagent's own transcript crosses from an endpoint that lists rl2.agent-scope; while its list isn't known (no
    // channel up), the drill-in reads on and says why nothing comes
    if (key === 'subagent-rows' && remote?.capabilities != null && !remote.capabilities.includes(AGENT_SCOPE_CAPABILITY)) return closed(LANE_A_WORDS.remoteSubagentRows(here));
    const own = OWN_WORDS[key];
    if (own !== undefined) return closed(own);
    if (key === 'subagent-rows') return AVAILABLE;
    // board 940: during the move only the send is open, ahead of Take over, which would stop the worker it moved to
    if (moving) return key === 'send' ? AVAILABLE : closed(live ?? sentence(LANE_A_WORDS.noBridge));
    if (key === 'take-over') return record && (record.holder.kind === 'terminal' || record.holder.kind === 'background_job') && canTakeOver(record.holder) ? AVAILABLE : closed(LANE_A_WORDS.takeOver);
    if (key === 'send' && remote && state.wake && linkReason === null) return AVAILABLE;
    if (live !== null) return closed(live);
    if (key === 'media' && remote !== undefined) {
      if (remote.capabilities == null) return closed(LANE_A_WORDS.checkingMedia(here));
      if (!remote.capabilities.includes(TERMINAL_MEDIA_CAPABILITY)) return closed(LANE_A_WORDS.remoteMedia(here));
      if (!state.launch) return closed(LANE_A_WORDS.noBridge);
      if (!state.ops.includes('media')) return closed(notInSminos(state));
    }
    if (unanswerable !== null && (key === 'answer' || key.startsWith('decide'))) return closed(unanswerable);
    if (key === 'answer') return AVAILABLE;
    const act = ACT_OF[key];
    const pending = act === undefined ? null : inFlight(act.control, act.target);
    if (pending !== null) return pending;
    const op = OP_OF[key];
    if (op !== undefined) {
      if (!state.ops.includes(op)) return closed(`Not in this session’s sminos${state.sminos ? ` (${state.sminos})` : ''}`);
      if (key !== 'interrupt') return AVAILABLE;
      if (!state.turn.running) return closed(LANE_A_WORDS.idle);
      return remote !== undefined && state.controls[TURN_CONTROL]?.available !== true ? closed(sentence(STOPS_ANY(remote.machine))) : AVAILABLE; // RW10 G2
    }
    if (!CONTROLLED.has(key)) return closed(LANE_A_WORDS.widget);
    const given = state.controls[key];
    if (given === undefined) return closed(notInSminos(state));
    if (!given.available) return closed(sentence(given.reason ?? notInSminos(state)));
    if (key === 'mcp.enable' || key === 'mcp.disable' || key === 'mcp.reconnect') {
      const catalog = catalogNow();
      if (catalog === null) return closed(LANE_A_WORDS.catalog);
      const route = commandRoute(catalog, 'mcp', `${key.slice('mcp.'.length)} server`, here);
      if (route.kind !== 'command') return closed(sentence(route.kind === 'unavailable' ? route.reason : LANE_A_WORDS.widget));
    }
    return AVAILABLE;
  }

  // A `/` text by its slash route: run when the bridge's catalog says it runs, its outcome announced from its op.
  async function slashSend(text: string, press?: Press): Promise<HumanPromptResult> {
    if (state.wake) return { disposition: 'refused', started: false, reason: STOPPED_COMMAND };
    if (moving && live !== null) return { disposition: 'refused', started: false, reason: live }; // board 940: a command waits for the successor's bridge
    const typed = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
    if (!typed) return { disposition: 'refused', started: false, reason: LANE_A_WORDS.widget };
    const [, name, args = ''] = typed;
    const route = commandRoute(catalogNow(), name, args, here);
    if (route.kind === 'unavailable') return { disposition: 'refused', started: false, reason: route.reason };
    if (route.kind === 'widget') return { disposition: 'refused', started: false, reason: `Use the ${route.name} control` };
    const release = holdWatch();
    const result = await control(postMessage(client, press, 'laneA.command', { appSessionId, name, args: args.trim() })).finally(release);
    if (result.state === 'refused') return { disposition: 'refused', started: false, reason: result.message };
    if (result.state === 'unknown') return { disposition: 'refused', started: false, reason: LANE_A_WORDS.unknownCommand };
    const id = (result.result as { id?: unknown } | null | undefined)?.id;
    if (typeof id === 'string') announceCommand(appSessionId, name, id, client);
    return { disposition: 'sent', started: false };
  }

  const runs = () => stateNow().override?.model ?? stateNow().model;
  const machineModels = () => laneAModelsOf(appSessionId) as readonly ModelInfo[] | null;
  const models = () => modelRows(catalogNow(), machineModels(), runs());
  const current = () => ({ model: stateNow().override?.model ?? null, effort: stateNow().override?.effort ?? null });

  const bindings = (): FrameBindings => {
    const override = state.override;
    const rows = models();
    const modelClosed = capability('model');
    const named = modelName(rowRunning(rows, runs())?.value ?? runs(), rows, { effort: override?.effort ?? state.effort });
    const refusedWith = (reason: string) => async (): Promise<HookResult> => ({ ok: false, error: reason });
    return {
      location: { path: record ? workingFolder(record).path : '', branch: branchLabel(record ? workingBranch(record) : null, git), note: LANE_A_WORDS.location }, // UX wave U8c-2: the working folder's branch
      project: null,
      model: {
        value: { model: override?.model ?? null, effort: (override?.effort ?? null) as BridgeEffort | null },
        // what the session runs on (its latest request's, so a `/model` or `/effort` typed in the terminal too), an
        // override MAWS set naming itself before the next request carries it; UX wave U4a (decision 19): named as every
        // chip is, from `modelRows`' names, and never Fast (no engine status)
        label: named?.text ?? NO_MODEL,
        name: named,
        options: rows,
        disabled: modelClosed.available ? null : modelClosed.reason,
        // Only what changed goes: the bridge's `model` op replaces both, and main keeps the other as it reads it fresh.
        set: async (next) => {
          if (!modelClosed.available) return { ok: false, error: modelClosed.reason };
          const now = current();
          const change = { ...(next.model !== now.model && { model: next.model }), ...(next.effort !== now.effort && { effort: next.effort }) };
          if (Object.keys(change).length === 0) return { ok: true };
          const result = await control(client.invoke('laneA.model', { appSessionId, ...change }));
          return result.state === 'done' ? { ok: true } : { ok: false, error: result.state === 'refused' ? result.message : LANE_A_WORDS.unknown };
        },
      },
      // the mode as the session reported it, or none; never set from here
      mode: {
        ...(state.mode === null ? { value: null, unreported: true, disabled: LANE_A_WORDS.modeUnreported } : { value: state.mode.mode, reportedAt: state.mode.at, disabled: LANE_A_WORDS.mode }),
        options: MODE_OPTIONS.map((o) => o.mode),
        refusal: null,
        autoUnavailable: null,
        set: refusedWith(LANE_A_WORDS.mode),
      },
      directories: { value: [...(record?.additionalDirectories ?? [])], options: [], disabled: LANE_A_WORDS.directories, set: refusedWith(LANE_A_WORDS.directories) },
      tools: null, // board ticket 421: a session another process runs has no MAWS tools to choose
    };
  };

  return {
    capability,
    answerCapability: (item: AttentionItem, answer: RequestAnswer) => {
      if (live !== null) return closed(live);
      if (unanswerable !== null) return closed(unanswerable);
      const requestId = item.request.requestId ?? undefined;
      const pending = requestId === undefined ? null : (inFlight('answer', requestId) ?? inFlight('decide', requestId) ?? inFlight('dismiss', requestId)); // M9: its answer on its way
      if (pending !== null) return pending;
      const raised = stateNow().pending.find((p) => p.request === item.request.requestId) ?? null;
      const told = item.request.requestId === null ? null : toldOf(useLaneA.getState().told.get(appSessionId)?.get(item.request.requestId), raised === null ? null : { launch: stateNow().launch, appearance: raised.appearance });
      if (told?.terminalOnly === true || (raised !== null && pastWindow(raised, Date.now()))) return closed(RACE.terminal); // M6: the terminal's alone
      return laneAAnswerCapability(raised, answer, state.controls, remote);
    },
    async send(content, options) {
      const refuse = (reason: string): HumanPromptResult => ({ disposition: 'refused', started: false, reason });
      if (options.current?.() === false) return { disposition: 'refused', started: false };
      // UX wave U4a (l3-input-03): MAWS keeps no queue for a terminal session, so a prompt kept for after a running turn is
      // refused there, nothing sent, before the caller's size check (a refusal by state comes first, as the seam's does)
      if (options.when === 'after' && stateNow().turn.running) return refuse(TERMINAL_KEEPS_NO_QUEUE);
      const parts = partsOf(content as string | readonly Block[], options.attachmentNames);
      if (parts === null) return refuse(LANE_A_WORDS.otherContent);
      const { text, files } = parts;
      const words = files.length === 0 || text.trim() !== '';
      const sendable = capability('send');
      if (words && !sendable.available) return refuse(sendable.reason);
      if (remote && files.length > 0 && text.length > REMOTE_TERMINAL_TEXT_MAX) return refuse(LANE_A_WORDS.longCaption);
      if (options.precheck?.() === false) return { disposition: 'refused', started: false };
      // M7: the files first, so they are queued for the turn the words start; nothing goes unless all of it can
      if (files.length > 0) {
        if (files.length > FILES_MAX) return refuse(LANE_A_WORDS.tooManyFiles);
        if (text.trimStart().startsWith('/')) return refuse(LANE_A_WORDS.commandWithFiles);
        const media = capability('media');
        if (!media.available) return refuse(media.reason);
        // This Mac's plain upload has no claim to recover. The remote commit goes under its press instead.
        if (!remote && options.press !== undefined && !(await options.press.start())) return { disposition: 'refused', started: false };
        const release = holdWatch(); // the upload's states are followed from its op messages
        // Keep the launch shown at the press, even if the watch moved on while main recorded it.
        const input = {
          appSessionId, files,
          ...(remote !== undefined && state.launch !== null && { shown: state.launch }),
          ...(options.press?.conversation != null && { conversation: options.press.conversation }),
        };
        const uploaded = await mediaResult(remote && options.press
          ? options.press.send('laneA.media', input, words ? text : null)
          : client.invoke('laneA.media', input)).finally(release);
        if (uploaded.state === 'refused') return refuse(sentence(uploaded.message));
        if (uploaded.state === 'unknown') return { ...refuse(LANE_A_WORDS.unknownMedia), unsure: true };
        const upload = (uploaded.result as { upload?: unknown } | null | undefined)?.upload;
        if (typeof upload === 'string') followUpload(appSessionId, upload, files.map((f) => f.name), client);
        if (!words) return { disposition: stateNow().turn.running ? 'steered' : 'sent', started: false };
        if (!remote) options.press?.left(text);
        if (remote && (uploaded.result as { interrupted?: unknown } | null)?.interrupted === true) return refuse(LANE_A_WORDS.wordsAfterFiles('the connection was interrupted'));
        if (remote && stateNow().launch !== state.launch) return refuse(LANE_A_WORDS.wordsAfterFiles('the terminal session changed'));
      }
      if (text.trimStart().startsWith('/')) return slashSend(text, options.press);
      const caption = remote && (files.length > 0 || options.press?.less);
      if (caption && !state.launch) return refuse(LANE_A_WORDS.wordsAfterFiles('the terminal session changed'));
      const result = await postMessage(client, options.press, 'laneA.send', { appSessionId, text, ...((caption || (remote && !state.wake && options.origin === 'reply')) && state.launch && { shown: state.launch }) });
      if (!result.ok && files.length > 0) return refuse(mayHaveArrivedHere(result.error) ? LANE_A_WORDS.wordsAfterFilesUnknown : LANE_A_WORDS.wordsAfterFiles(result.error.message));
      if (!result.ok) throw new Error(sendErrorWords(result.error), { cause: result.error });
      const out = result.value;
      if (out.state === 'entered') return { disposition: stateNow().turn.running ? 'steered' : 'sent', started: false, ...(out.uuid !== undefined && { messageUuid: out.uuid as MessageUuid }) };
      if (out.state === 'refused') {
        // board 525: another member's session refused the words at the member's grade: said with whom to ask, and learnt
        const reason = out.code === 'grade' && learnReaderGrade(appSessionId, 'view') ? READER.notSent(whomToAsk(appSessionId)) : (out.reason ?? 'The session did not take the message');
        return refuse(files.length > 0 ? LANE_A_WORDS.wordsAfterFiles(reason) : reason);
      }
      return { disposition: 'unconfirmed', started: false }; // its line says where it is
    },
    // The bridge holds no MAWS queue, so Stop and Esc both interrupt.
    async interrupt() {
      const { bridge, launch, turn } = stateNow();
      // main says why a session that is not live takes none; a remote refusal is the whole sentence, as main's are
      const none = !turn.running && !turn.unknown;
      if (bridge === 'live' && none) return failed(remote === undefined ? NO_TURN() : failureWords('session.interrupt', NO_TURN(remote.machine)), { refusal: 'no-turn' });
      const presented = { launch, ...(none ? { turn: null } : turn.id !== undefined && { turn: turn.id }) };
      const result = await control(client.invoke('laneA.interrupt', { appSessionId, presented }));
      if (result.state === 'done') return { ok: true, value: { stillQueued: [], cancelled: [] } };
      return result.state === 'refused' ? failed(result.message, { refusal: result.code }) : failed(LANE_A_WORDS.unknownStop(remote?.machine ?? 'The terminal'), { unknown: result.why });
    },
    async answer(item, answer, presentedEventId) {
      if (presentedEventId == null) return failed(UNBOUND_ANSWER, { refusal: 'not-presented' });
      const { launch, pending } = stateNow();
      const raised = pending.find((p) => p.request === item.request.requestId);
      if (raised === undefined) {
        if (stateNow().settled.some((s) => s.request === item.request.requestId)) return { ok: true, value: { outcome: 'not_pending' } };
        return failed(REQUEST_CHANGED_WORDS(remote?.machine), { refusal: 'request-changed' });
      }
      if (laneARequestId(raised) !== presentedEventId) return failed(REQUEST_CHANGED_WORDS(remote?.machine), { refusal: 'request-changed' });
      const presented = await presentedAnswerOf(raised, launch);
      const result = await client.invoke('laneA.answer', { appSessionId, request: raised.request, answer, presented });
      if (!result.ok) return { ok: false, error: result.error };
      return answered(appSessionId, raised.request, result.value, {
        isAnother: () => {
          const now = stateNow();
          const current = now.pending.find((p) => p.request === raised.request);
          return now.launch !== launch || (current !== undefined && current.appearance !== raised.appearance);
        },
      });
    },
    bindings,
    queue: () => null,
    // A retry asks again as a new op: the bridge keeps no log of side questions.
    async btw(question) {
      const release = holdWatch(); // its answer is followed by the side store
      const result = await control(client.invoke('laneA.btw', { appSessionId, prompt: question })).finally(release);
      if (result.state === 'refused') return failed(result.message, { refusal: result.code });
      if (result.state === 'unknown') return failed(LANE_A_WORDS.unknownAsk, { unknown: result.why, ...(result.id !== undefined && { opId: result.id }) });
      const id = (result.result as { id?: unknown } | null | undefined)?.id;
      return typeof id === 'string' ? { ok: true, value: { opId: id } } : failed(LANE_A_WORDS.unknownAsk, { unknown: 'no-id' });
    },
    command(name, args) {
      const release = holdWatch(); // its outcome is followed by the caller
      return control(client.invoke('laneA.command', { appSessionId, name, args })).finally(release);
    },
    compact: (instructions) => control(client.invoke('laneA.compact', { appSessionId, ...(instructions !== undefined && instructions !== '' && { instructions }) })),
    stopAgent: (agentId) => control(client.invoke('laneA.stopAgent', { appSessionId, agentId })),
    tell: (agentId, text) => control(client.invoke('laneA.tell', { appSessionId, agentId, text })),
    stopTask: (taskId) => control(client.invoke('laneA.stopTask', { appSessionId, taskId })),
    turn: () => {
      const { turn: now } = stateNow();
      return { running: now.running, ...(now.unknown && { unknown: true as const }) };
    },
    slash(_engine, registered) {
      const catalog = catalogNow();
      const widgets = new Set([...registered].filter((name) => BACKED_WIDGETS.has(name)));
      const unavailable: Record<string, string> = {};
      // why each command of the catalog can't run from here, by the lifted desk-web rules (`catalog.ts`)
      for (const item of catalog === null ? [] : slashItems(catalog, here, null)) {
        if (item.action.kind === 'unavailable' && !BACKED_WIDGETS.has(item.name)) unavailable[item.name] = item.action.hint;
      }
      for (const { name } of WIDGET_COMMANDS) {
        if (widgets.has(name) || catalog?.commands.some((c) => c.name === name)) continue;
        unavailable[name] = name === 'rewind' ? LANE_A_WORDS.rewind : catalog === null ? LANE_A_WORDS.catalog : LANE_A_WORDS.widget;
      }
      const listed: SessionCatalog = {
        launchId: `lane-a:${catalog?.fingerprint ?? ''}`,
        revision: catalog === null ? 0 : 1,
        commands: (catalog?.commands ?? []).map((entry) => {
          const route = offered(entry);
          return { name: entry.name, description: entry.description, argumentHint: route.forms?.hint ?? (route.forms?.args === 'required' ? '<arguments>' : null), builtin: entry.source === 'builtin' };
        }),
        agents: [],
        skills: catalog?.skills ?? [],
        terminalOnly: [],
        unavailable,
      };
      return { catalog: listed, widgets };
    },
  };
}
