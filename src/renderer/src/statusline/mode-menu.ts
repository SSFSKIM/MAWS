// The permission-mode menu's logic, shared by the status line's mode popover and the composer toolbar's Mode chip (C7
// execution document, "Composer frame" Mode and "Status line popovers and usage" mode: "the same menu"). The chip and
// the popover show only the engine's effective mode, with a refusal code in words; every change is
// `session.setPermissionMode`, and what shows afterwards is the engine's answer, never the optimistic choice.
import { formatAgo } from '@shared/app/date-format';
import type { AutoModeRefusalCode, PermissionMode } from '@shared/graph/enums';
import type { SessionRecord } from '@shared/graph/session';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ListModelsResponse } from '@shared/wire/control';
import { ipc } from '../ipc/client';
import { transportWords } from '../ipc/transport-words'; // C11
import { acquireSession, refusalWords } from '../sessions/acquire'; // P2-A

type ModelOption = ListModelsResponse['models'][number]; // C3's `session.listModels` entry

export interface ModeOption {
  mode: PermissionMode;
  description: string;
  confirm: boolean; // asks before switching
  separatorBefore?: boolean; // set apart from the rows above it, in the warning tone (UX wave U4a, decision 25)
}

// UX wave U4 (l3-input-10; charter §5.1 as amended by the wave's U4 record, after Claude Desktop's list): Auto, MAWS's
// default (D-18), then Manual, Accept edits and Plan, and Bypass permissions set apart after a separator, in the warning
// tone with its line. ⇧Tab keeps the terminal's cycle (`CYCLE`, below), which this order does not touch.
export const MODE_OPTIONS: readonly ModeOption[] = [
  { mode: 'auto', description: 'A classifier approves what is safe and asks for the rest', confirm: false },
  { mode: 'default', description: 'Asks before each tool that needs approval', confirm: false },
  { mode: 'acceptEdits', description: 'File edits are approved; other tools ask', confirm: false },
  { mode: 'plan', description: 'Reads and plans; changes nothing', confirm: false },
  { mode: 'bypassPermissions', description: 'Every tool runs without asking', confirm: true, separatorBefore: true },
];

export const BYPASS_CONFIRM = 'Bypass permissions runs every tool without asking, file edits and shell commands included.';

// The refusal codes of `set_permission_mode` in words (X6 requires the UI to surface them).
export const MODE_REFUSAL_WORDS: Record<AutoModeRefusalCode, string> = {
  auto_mode_settings: 'Auto mode is disabled by settings',
  auto_mode_circuit_breaker: 'Auto mode paused by its circuit breaker',
  auto_mode_fast_mode: 'Auto mode is unavailable with fast mode',
  auto_mode_model: 'This model does not support auto mode',
  auto_mode_unavailable: 'Auto mode is unavailable',
};

const CYCLE: readonly PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

// ⇧Tab's order: default → acceptEdits → plan → auto → default, skipping auto when it cannot be chosen; any other mode
// (bypass, dontAsk, unknown) cycles to default.
export function nextMode(current: PermissionMode | null, autoAvailable: boolean): PermissionMode {
  const cycle = autoAvailable ? CYCLE : CYCLE.filter((m) => m !== 'auto');
  const at = current === null ? -1 : cycle.indexOf(current);
  return at === -1 ? 'default' : cycle[(at + 1) % cycle.length];
}

// Why auto cannot be chosen: `session.listModels` does not mark the session's model `supportsAutoMode: true` (W3: Haiku's
// live row omits the key, reads.jsonl seq 3, and the engine refuses it). An unknown model (the list not read yet, or the
// model not in it) is offered; the engine then refuses in words. The model asked for decides before the one the last
// init frame named: an accepted `set_model` is the engine's model at once (pass2/auto-routed seq 151 then 155 refused,
// no turn between).
export function autoUnavailableReason(models: readonly Pick<ModelOption, 'value' | 'resolvedModel' | 'supportsAutoMode'>[] | null, model: EngineSessionStatus['model']): string | null {
  const rowOf = (name: string | null) => (name === null ? undefined : models?.find((m) => m.value === name || m.resolvedModel === name));
  const option = rowOf(model.requested) ?? rowOf(model.resolved);
  return option !== undefined && option.supportsAutoMode !== true ? MODE_REFUSAL_WORDS.auto_mode_model : null;
}

// The menu's input: the frame's binding fields (value, options, disabled, set) with the two facts only the mode menu
// reads. It is its own type, not assignable to M4's ChipBinding; M4 types `FrameBindings.mode: ModeBinding`.
export interface ModeBinding {
  value: PermissionMode | null; // the effective mode; null while nothing is known (an unstarted session's default)
  options: PermissionMode[];
  disabled: string | null; // why no mode can be chosen now
  // UX wave U6b-5a: a taken change may say the mode the engine answered it with (`session.setPermissionMode`'s
  // `effective`), which the chip shows once the session's status reports it
  set: (mode: PermissionMode) => Promise<{ ok: true; effective?: PermissionMode } | { ok: false; error: string }>;
  refusal: AutoModeRefusalCode | null; // why the requested mode was refused, shown in words
  autoUnavailable: string | null; // why auto is disabled in the list
  starts?: boolean; // P2-A: a choice starts the session first (no ready process); the menu says "Starting…" meanwhile
  // P5 O9 (the sitting): nothing reports this session's mode (a terminal session driven through its bridge), so the chip
  // names none; `value` null is then no mode, never MAWS's default
  unreported?: boolean;
  // sminos 1.27.14: when the session reported `value` (epoch ms), where the mode is the one a session reported rather
  // than one MAWS set (a terminal session driven through its bridge); the chip says how long ago
  reportedAt?: number;
}

// How long ago a session reported the mode shown (the chip's title, Session info's note).
export const modeReported = (at: number, now: number): string => `Reported ${formatAgo(Math.max(0, now - at))}`;

export const NOT_RUNNING = 'The session is not running';
export { STARTING_SESSION } from '../sessions/acquire'; // P2-A: the menu's line while a choice starts the session

// A started session's binding: the effective mode from C3's status (the record's when no process is live) and
// `session.setPermissionMode` for a ready process.
// P2-A (2026-10-09; the execution document §5.6): a record with no ready process is not refused: a choice starts it
// (`chip`) and then sets the mode; `unavailable` is why no choice can start it (a terminal or a job holds it, it is
// archived), in words. Bypass's inline confirm (ModeMenu) runs before `set`, so a cancelled confirm starts nothing.
export function liveModeBinding(
  record: Pick<SessionRecord, 'appId' | 'permissionMode' | 'model'>,
  status: EngineSessionStatus | null,
  models: readonly ModelOption[] | null,
  client: MawsBridge = ipc,
  unavailable: string | null = null,
  acquires = true, // P5 O7 M2: false where the session's host resumes it for the change itself (lane B on another machine)
): ModeBinding {
  const mode = status?.permissionMode ?? record.permissionMode;
  const ready = status?.process === 'ready' || !acquires;
  return {
    // the engine reports its mode with its first turn; a session that has had none is in the one it was started in
    value: mode.effective ?? (mode.refusal === null ? mode.requested : null),
    options: MODE_OPTIONS.map((o) => o.mode),
    disabled: ready ? null : unavailable,
    refusal: mode.refusal,
    autoUnavailable: autoUnavailableReason(models, status?.model ?? record.model),
    starts: !ready, // P2-A
    async set(next) {
      // P2-A start
      if (!ready) {
        if (unavailable !== null) return { ok: false, error: unavailable };
        const outcome = await acquireSession(record.appId, 'chip', {}, client);
        if (outcome.status !== 'ready') return { ok: false, error: refusalWords(outcome) ?? outcome.status };
      }
      // P2-A end
      const result = await client.invoke('session.setPermissionMode', { appSessionId: record.appId, mode: next });
      if (!result.ok) return { ok: false, error: transportWords(result.error) }; // C11: a rejected invoke in words, the mode kept
      // C3's host answers a refusal with the control error's message beside its code: the code's words come first
      if (result.value.refusal !== null) return { ok: false, error: MODE_REFUSAL_WORDS[result.value.refusal] };
      if (result.value.error !== null) return { ok: false, error: result.value.error };
      return { ok: true, effective: result.value.effective }; // UX wave U6b-5a: the mode said aloud waits for this one
    },
  };
}
