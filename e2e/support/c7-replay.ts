// C7's replay launches for its end-to-end specs: every `LaunchSpec` spreads from C7's one list of launch fields
// (`src/shared/composer/launch-defaults.ts`, which the Diagnostics launcher uses too; C10 is about to make new X6 fields
// mandatory, and the rebase is a change there), the bridge helpers, and the journal builders that put synthetic turns
// behind C3's handshake prelude.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { launchDefaults } from '../../src/shared/composer/launch-defaults';
import { REPO_ROOT } from './launch';

export const replaySpec = (appSessionId: string, replay: string, over: Partial<LaunchSpec> = {}): LaunchSpec => ({
  ...launchDefaults(appSessionId as AppSessionId, '/tmp/maws-e2e-replay'),
  ...over,
  appSessionId: appSessionId as AppSessionId,
  replay,
});

export function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}
export function value<N extends CommandName>(result: CommandResult<N>): CommandOutput<N> {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

export async function launchReady(page: Page, appSessionId: string, replay: string, over: Partial<LaunchSpec> = {}): Promise<void> {
  expect(value(await invoke(page, 'session.launch', { spec: replaySpec(appSessionId, replay, over) }))).toMatchObject({ status: 'launching' });
  await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId })).process).toBe('ready');
}

type Row = { seq: number; direction: 'in' | 'out' | 'meta'; at: string; frame: Record<string, unknown> };
const rowsOf = (path: string): Row[] =>
  readFileSync(join(REPO_ROOT, path), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Row);

// C3's handshake prelude, then `turns` human turns: the `user` write the replay holds at, the engine's `started`, a
// `result` and `completed`, so each turn ends and the next message is written rather than queued. The first turn
// carries `pass2/auto-routed`'s first `system/init` after its `started`, as the engine sends it (the catalogue's skills
// and terminal-only commands arrive there); an init before any prompt would open an engine turn.
export function turnsJournal(dir: string, name: string, turns: number): string {
  const journal = humanTurns();
  for (let k = 1; k <= turns; k++) journal.turn(k);
  return writeJournal(dir, `${name}-${turns}`, journal.rows);
}

// The prelude and a builder of human turns behind it (turnsJournal's), for journals that add rows between turns.
function humanTurns() {
  const rows: Row[] = [...rowsOf('test/fixtures/engine/replay-handshake.jsonl')];
  const init = rowsOf('spikes/protocol-probe/fixtures/pass2/auto-routed.jsonl').find((r) => r.seq === 9)!;
  const bash = rowsOf('spikes/protocol-probe/fixtures/pass2/bash-context-echoed.jsonl');
  const result = bash.find((r) => r.seq === 30)!.frame;
  const session = init.frame.session_id as string;
  let seq = rows.at(-1)!.seq;
  const at = '2026-09-29T12:00:00.000Z';
  const push = (direction: Row['direction'], frame: Record<string, unknown>) => rows.push({ seq: ++seq, direction, at, frame });
  const uuidOf = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
  // `work`, the engine's own frames in the turn; `ends` false leaves it running
  const turn = (k: number, { content = `turn ${k}`, work = [], ends = true }: { content?: string; work?: Record<string, unknown>[]; ends?: boolean } = {}) => {
    const uuid = uuidOf(k);
    push('out', { type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null, origin: { kind: 'human' } });
    push('in', { type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: `10000000-0000-4000-8000-${String(k).padStart(12, '0')}`, session_id: session });
    if (k === 1) push('in', init.frame);
    for (const frame of work) push('in', { ...frame, session_id: session });
    if (!ends) return;
    push('in', { ...result, session_id: session, uuid: `20000000-0000-4000-8000-${String(k).padStart(12, '0')}`, user_message_uuid: uuid, user_message_uuids: [uuid] });
    push('in', { type: 'command_lifecycle', command_uuid: uuid, state: 'completed', uuid: `30000000-0000-4000-8000-${String(k).padStart(12, '0')}`, session_id: session });
  };
  return { rows, push, turn, uuidOf };
}

// RW5: a launch with more behind it than an opening carries whole (src/shared/host/light-launch.ts): `turns` finished
// turns, about 24 KB each, then one that runs: a few calls that fill what an opening carries whole, the turn's prompt
// not among it, and draw as one line, so it opens with less than a pane of rows; then one that answered with
// `largeBytes`, more than a page brings.
export interface LongLaunch { path: string; prompts: string[]; largeCall: string; largeEnd: string }
export function longLaunchJournal(dir: string, name: string, turns: number, largeBytes: number): LongLaunch {
  const PARTS = ['the outbox', 'the retry queue', 'the session index', 'the attachment store', 'the sign-in page', 'the search box', 'the export', 'the sidebar', 'the updater', 'the crash reporter', 'the settings page', 'the notification list', 'the composer', 'the file tree', 'the command palette', 'the usage meter'];
  const journal = humanTurns();
  const text = rowsOf('spikes/protocol-probe/fixtures/pass2/bash-context-echoed.jsonl').find((r) => r.seq === 26)!.frame as { message: Record<string, unknown>; timestamp: string };
  let minted = 0;
  const uuid = () => `60000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;
  const says = (block: Record<string, unknown>) => ({ ...text, uuid: uuid(), message: { ...text.message, id: `msg_e2elong${minted}`, content: [block] } });
  const runs = (id: string, command: string, description: string, stdout: string) => [
    says({ type: 'tool_use', id, name: 'Bash', input: { command, description }, caller: { type: 'direct' } }),
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: stdout, is_error: false }] }, parent_tool_use_id: null, uuid: uuid(), timestamp: text.timestamp, tool_use_result: { stdout, stderr: '', interrupted: false, isImage: false } },
  ];
  const log = (part: string, bytes: number, last = '') => {
    let out = '';
    for (let n = 1; out.length < bytes; n++) out += ` ✓ ${part.replace('the ', '').replaceAll(' ', '-')}.test.ts > case ${n} holds after a restart (${(n * 37) % 90} ms)\n`;
    return out + last;
  };
  const prompts: string[] = [];
  for (let k = 1; k <= turns; k++) {
    const part = PARTS[(k - 1) % PARTS.length]!;
    const content = `Check ${part} before the release${k > PARTS.length ? ` again, pass ${k}` : ''}.`;
    prompts.push(content);
    journal.turn(k, {
      content,
      work: [
        says({ type: 'text', text: `I’ll read ${part} and run its tests.` }),
        ...runs(`toolu_e2elong${k}`, `pnpm test ${part.split(' ').at(-1)}`, `Run the tests of ${part}`, log(part, 22_000)),
        says({ type: 'text', text: `**${part[0]!.toUpperCase()}${part.slice(1)} is ready.**\n\nIts tests pass, and I found nothing that should hold the release:\n\n- a restart in the middle of a write leaves the last whole state;\n- a second window sees the change within a second;\n- an error from the disk is shown where it happened, with a way to try again.\n\nOne thing to know: the first start after the update reads the old format once and writes the new one, which takes about a second for a large profile.` }),
      ],
    });
  }
  const last = 'Now run everything once more and tell me what is left.';
  prompts.push(last);
  const largeEnd = 'All 14,208 checks passed.';
  journal.turn(turns + 1, {
    content: last, ends: false,
    work: [...PARTS.slice(0, 5).flatMap((part, n) => runs(`toolu_e2elast${n}`, `pnpm test ${part.split(' ').at(-1)}`, `Run the tests of ${part}`, log(part, 21_000))), says({ type: 'text', text: 'Running the whole suite, with every case in its output.' }), ...runs('toolu_e2elongall', 'pnpm test --reporter=verbose', 'Run every test', log('everything', largeBytes, `${largeEnd}\n`)), says({ type: 'text', text: 'Everything passes. I’m writing up what is left for the release.' })],
  });
  return { path: writeJournal(dir, name, journal.rows), prompts, largeCall: 'toolu_e2elongall', largeEnd };
}

// RW10 G13: a launch of more than one first answer (FIRST_ANSWER_BYTES) and several pages before it: `turns` finished
// turns of `calls` short commands, then the engine's answer to a rewind to the message of turn `rewindTo`. `phrase` is
// said in the first turn alone.
export interface DenseLaunch { path: string; prompts: string[]; phrase: string; rewound: MessageUuid; seen: MessageUuid }
export function denseLaunchJournal(dir: string, name: string, turns: number, calls: number, rewindTo: number): DenseLaunch {
  const journal = humanTurns();
  const text = rowsOf('spikes/protocol-probe/fixtures/pass2/bash-context-echoed.jsonl').find((r) => r.seq === 26)!.frame as { message: Record<string, unknown>; timestamp: string };
  let minted = 0;
  const uuid = () => `70000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;
  const says = (block: Record<string, unknown>) => ({ ...text, uuid: uuid(), message: { ...text.message, id: `msg_e2edense${minted}`, content: [block] } });
  const phrase = 'the cobalt manifest';
  const prompts: string[] = [];
  for (let k = 1; k <= turns; k++) {
    const content = `Go through shard ${k} of the archive.`;
    prompts.push(content);
    const work: Record<string, unknown>[] = [];
    for (let n = 1; n <= calls; n++) {
      const id = `toolu_e2edense${k}x${n}`;
      const stdout = Array.from({ length: 12 }, (_, line) => `shard ${k}, file ${n}, block ${line}: checksum ${(k * 7919 + n * 104729 + line * 31).toString(16)} matches the index`).join('\n');
      work.push(
        says({ type: 'tool_use', id, name: 'Bash', input: { command: `verify --shard ${k} --file ${n} --against index.${k}.json --report short`, description: `Verify file ${n} of shard ${k}` }, caller: { type: 'direct' } }),
        { type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: stdout, is_error: false }] }, parent_tool_use_id: null, uuid: uuid(), timestamp: text.timestamp, tool_use_result: { stdout, stderr: '', interrupted: false, isImage: false } },
      );
    }
    const paragraphs = Array.from({ length: 6 }, (_, n) => `Part ${n + 1} of shard ${k}: the blocks were read in order, each compared with the index and with the copy kept beside it, and the few that had been written twice hold the same bytes both times.`);
    journal.turn(k, { content, work: [...work, says({ type: 'text', text: `**Shard ${k} is sound.**${k === 1 ? ` It is where ${phrase} is kept.` : ''}\n\n${paragraphs.join('\n\n')}` })] });
  }
  const [rewound, seen] = [journal.uuidOf(rewindTo) as MessageUuid, journal.uuidOf(turns) as MessageUuid];
  const requestId = '40000000-0000-4000-8000-000000000002';
  journal.push('out', { type: 'control_request', request_id: requestId, request: { subtype: 'rewind_conversation', target_message_uuid: rewound, last_seen_user_message_uuid: seen, interrupt_if_running: false } });
  journal.push('in', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { rewound: true, targetMessageUuid: rewound, prefillText: prompts[rewindTo - 1], precedingAssistantUuid: null } } });
  journal.turn(turns + 1);
  return { path: writeJournal(dir, name, journal.rows), prompts, phrase, rewound, seen };
}

function writeJournal(dir: string, name: string, rows: Row[]): string {
  const path = join(dir, `${name}-${Date.now()}.jsonl`);
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

// Edit-and-resubmit against the replay: two turns, the `rewind_conversation` to turn 2 (the edited message), answered
// `rewound: true` at once, then the resent prompt as turn 3. The replay matches the `user` write by type, so the
// resend's text is read from the `user.message` event, and a second `rewind_conversation` would end the replay as a
// mismatch.
export function rewindJournal(dir: string, name: string): string {
  const journal = humanTurns();
  journal.turn(1);
  journal.turn(2);
  const requestId = '40000000-0000-4000-8000-000000000001';
  const target = journal.uuidOf(2);
  journal.push('out', { type: 'control_request', request_id: requestId, request: { subtype: 'rewind_conversation', target_message_uuid: target, last_seen_user_message_uuid: target, interrupt_if_running: false } });
  journal.push('in', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { rewound: true, targetMessageUuid: target, prefillText: 'turn 2', precedingAssistantUuid: null } } });
  journal.turn(3);
  return writeJournal(dir, `${name}-rewind`, journal.rows);
}

// W10: `queue-and-interrupt` as the one Send meets it. The probe's second prompt, written into the running turn (seq
// 146) and queued by the engine (seq 150), is the Send's `next` steer; the plain stop (⌘.) first withdraws it into
// MAWS's queue with `cancel_async_message`, answered as `pass3/steer-next-cancelled` answers one (seq 34-36: the
// steer's `cancelled`, then `cancelled: true`), then interrupts (seq 190, its answer cancelling nothing, since the
// steer is already withdrawn; the probe's own cancel of it at seq 191 is dropped); Resume releases the held entry as the
// next prompt (seq 199). UX wave U4a (M8, the Stop scene): with `releases: 2` a second held message follows the first
// once its turn ends, as one more human turn in place of the probe's `bash_command` (seq 233, 235 to 237) and its exit
// (238), so the queue's second release is a recorded write.
export function steerStopJournal(dir: string, name: string, releases: 1 | 2 = 1): string {
  const rows = rowsOf('spikes/protocol-probe/fixtures/queue-and-interrupt.jsonl').map((row) => {
    // App recording variant: the interrupt is a person cancelling, not the probe's diagnostic interrupt.
    if (row.direction !== 'out' || row.seq !== 190) return row;
    const frame = row.frame as { request: Record<string, unknown> };
    return { ...row, frame: { ...frame, request: { ...frame.request, reason: 'user-cancel', cancel_queued: false } } };
  }).filter((r) => r.seq !== 191);
  const steer = rows.find((r) => r.seq === 146)!;
  steer.frame = { ...steer.frame, priority: 'next' };
  const session = rows.find((r) => r.seq === 150)!.frame.session_id;
  const interrupt = rows.findIndex((r) => r.seq === 190);
  const answer = rows.find((r) => r.seq === 192)!;
  answer.frame = { ...answer.frame, response: { ...(answer.frame.response as Record<string, unknown>), response: { still_queued: [], cancelled: [] } } };
  const withdrawal = rowsOf('spikes/protocol-probe/fixtures/pass3/steer-next-cancelled.jsonl')
    .filter((r) => [34, 35, 36].includes(r.seq))
    .map((r, k) => {
      const text = JSON.stringify(r.frame).replaceAll('d7fade79-6f39-40b6-91f3-9998597857b4', steer.frame.uuid as string);
      const frame = JSON.parse(text) as Record<string, unknown>;
      return { ...r, seq: 189 * 10 + k, frame: 'session_id' in frame ? { ...frame, session_id: session } : frame };
    });
  rows.splice(interrupt, 0, ...withdrawal);
  if (releases === 2) {
    const kept = rows.filter((r) => ![233, 235, 236, 237, 238].includes(r.seq)); // the first release's turn to its `completed` (234), without the exit
    const result = rowsOf('spikes/protocol-probe/fixtures/pass2/bash-context-echoed.jsonl').find((r) => r.seq === 30)!.frame;
    const uuid = '00000000-0000-4000-8000-000000000233';
    const at = kept.at(-1)!.at;
    const turn: Row[] = [
      { seq: 240, direction: 'out', at, frame: { type: 'user', uuid, message: { role: 'user', content: 'the second release' }, parent_tool_use_id: null, origin: { kind: 'human' } } },
      { seq: 241, direction: 'in', at, frame: { type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: '10000000-0000-4000-8000-000000000233', session_id: session } },
      { seq: 242, direction: 'in', at, frame: { ...result, session_id: session, uuid: '20000000-0000-4000-8000-000000000233', user_message_uuid: uuid, user_message_uuids: [uuid] } },
      { seq: 243, direction: 'in', at, frame: { type: 'command_lifecycle', command_uuid: uuid, state: 'completed', uuid: '30000000-0000-4000-8000-000000000233', session_id: session } },
    ];
    return writeJournal(dir, `${name}-steer-stop-2`, [...kept, ...turn]);
  }
  return writeJournal(dir, `${name}-steer-stop`, rows);
}

// UX wave U4a (M8, the Send now scene): Send now behind a running command, as `uxwave/u4p2-a-1` recorded it on engine
// 2.1.322 under the environment MAWS's launch sets. C3's prelude stands in for the probe's handshake (seq 3 to 11, and
// the answer to its thinking-display write at 14, which the host's own write is answered in place of); then the probe's
// prompt (seq 12) and its Bash call running a long `node` command, the message at the next step (37), the engine's own
// send-now request (40) answered `delivering` (41), the command moved to the background (43 to 46), the cut turn's end
// (`success`, `aborted_tools`, 47), the message's own turn (49 to 193), and the moved command's end (194, 195) with the
// engine's turn after it. The meta rows go, the exit (239) with them, so the replay waits for the test's end.
export function sendNowJournal(dir: string, name: string): string {
  const rows = rowsOf('spikes/protocol-probe/fixtures/uxwave/u4p2-a-1.jsonl').filter((r) => r.seq >= 12 && r.seq !== 14 && r.direction !== 'meta');
  return writeJournal(dir, `${name}-send-now`, [...rowsOf('test/fixtures/engine/replay-handshake.jsonl'), ...rows]);
}

// UX wave U1b (decision 22, probe 8): Stop while the main loop's permission prompt waits, as
// `uxwave/u1b-intpend-main-r1` recorded it on engine 2.1.322 under MAWS's launch: the probe's prompt (seq 18), its Bash
// call and the call's `can_use_tool` (39); the replay then holds at Stop's interrupt (43), recorded as the plain stop
// writes it; after it the engine's `control_cancel_request` for the request (44), the interrupt's answer (45), the
// rejected call's result (48), the turn's end (`error_during_execution`, 50) and idle (52). C3's prelude stands in for
// the probe's handshake (3 to 16); the maws server's tool listing (19, its answer 20 and its echo 24) and the answer to
// the thinking-display write (21) go, as do the meta rows; the probe's late allow (54) and its next prompt are cut, so
// the replay waits for the test's end.
export function stopPendingJournal(dir: string, name: string): string {
  const rows = rowsOf('spikes/protocol-probe/fixtures/uxwave/u1b-intpend-main-r1.jsonl').filter((r) => r.seq >= 18 && r.seq <= 52 && ![19, 20, 21, 24].includes(r.seq) && r.direction !== 'meta');
  return writeJournal(dir, `${name}-stop-pending`, [...rowsOf('test/fixtures/engine/replay-handshake.jsonl'), ...rows]);
}

// UX wave U1b (acceptance 8's first sentence, probe 9a): a message sent while MAWS's blocking ask waits, as
// `uxwave/u1b-askwait-mcp-answer-r1` recorded it on engine 2.1.322 under MAWS's launch. C3's prelude stands in for the
// probe's handshake (its initialize 3 and answer 6, the surface's attach and panes 7, 11 to 13 and 15, the
// thinking-display write 16 and its answer 21); the engine's own handshake with the `maws` server stays (4, 5, 8 to 10,
// 14; the tool listing 19, 20, 24), answered by the host's real server. Then the probe's prompt (18), the ask's
// `tools/call` (58), held; the message (63), which the engine queues (64); the ask's answer (66), its result (68), the
// message's replay (69) and start (70), the reply and the turn's end (80) and idle (82). The meta rows go, and the
// probe's end_session and exit (85 to 87), so the replay waits for the test's end.
export function askWaitJournal(dir: string, name: string): string {
  const prelude = new Set([3, 6, 7, 11, 12, 13, 15, 16, 21]);
  const rows = rowsOf('spikes/protocol-probe/fixtures/uxwave/u1b-askwait-mcp-answer-r1.jsonl').filter((r) => r.direction !== 'meta' && !prelude.has(r.seq) && r.seq <= 82);
  return writeJournal(dir, `${name}-ask-wait`, [...rowsOf('test/fixtures/engine/replay-handshake.jsonl'), ...rows]);
}

// UX wave U4b (M3's conditional step; the Decision Log's line on the first Mac run): Send now on a row that waits after
// the turn while a turn runs is a promote at `next` and then the engine's send-now request for the uuid it answered, as
// `uxwave/u4b-two-1` recorded it early in a shell call with a message already waiting (spikes/protocol-probe/
// findings-uxwave-u4b-send-now-early.txt): the probe's prompt (seq 12) and its Bash call (32); the message at the next
// step (37, queued 39); the promoted message at `next` (40) and the request naming it (41), answered `delivering` with
// both still queued (44); the command moved (46 to 48) and the turn cut (`success`, `aborted_tools`, 50); both messages
// `started` (53, 54) and read as one turn (the joined replay, 58). The replay matches a user write by its type and maps
// each recorded uuid onto the one the host minted, so the request's `message_uuid` is held to the promoted message's own.
// C3's prelude stands in for the probe's handshake, and the answer at 14 and the meta rows go, as in `sendNowJournal`.
export function sendNowAfterJournal(dir: string, name: string): string {
  const rows = rowsOf('spikes/protocol-probe/fixtures/uxwave/u4b-two-1.jsonl').filter((r) => r.seq >= 12 && r.seq !== 14 && r.direction !== 'meta');
  return writeJournal(dir, `${name}-send-now-after`, [...rowsOf('test/fixtures/engine/replay-handshake.jsonl'), ...rows]);
}

// UX wave U1c (M5, scene S1): a call auto mode blocked, its grant and the retry that ran, as the probe recorded them on
// engine 2.1.322 under MAWS's launch (`uxwave/u1-soft-seeded-1`). C3's prelude stands in for the probe's handshake, and
// the probe's prompt is the first write; the answer to its thinking-display write goes (the host's own write is
// answered in its place), and the meta rows with it, the exit included, so the replay waits for the test's end. The
// replay holds at the grant's `user` write until the press writes it.
export function recordedBlockJournal(dir: string, name: string): string {
  const rows = rowsOf('spikes/protocol-probe/fixtures/uxwave/u1-soft-seeded-1.jsonl');
  const thinking = rows.find((r) => r.direction === 'out' && r.frame.type === 'control_request' && (r.frame.request as { subtype?: string }).subtype === 'set_max_thinking_tokens')!.frame.request_id;
  const answersThinking = (r: Row) => r.direction === 'in' && r.frame.type === 'control_response' && (r.frame.response as { request_id?: string }).request_id === thinking;
  const prompt = rows.findIndex((r) => r.direction === 'out' && r.frame.type === 'user');
  const kept = rows.slice(prompt).filter((r) => r.direction !== 'meta' && !answersThinking(r));
  return writeJournal(dir, `${name}-u1-soft-seeded-1`, [...rowsOf('test/fixtures/engine/replay-handshake.jsonl'), ...kept]);
}

// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M4 "Proves", e2e:c7):
// the wire sitting's recordings of the real engine and sminos, derived, never edited. Each takes, at the session's ready
// (before its first `user` row), `qsheet-c5-m1-p8`'s `mcp_status` exchange (seq 11 and 12), row 2's evidence that the
// process shows sminos's tool (server `sminos`, source `plugin`, `AskUserQuestion` among its tools); none of the W
// recordings asked it. The hold is a `get_sandbox_dialog` (`reads.jsonl` seq 74 and 75): the engine waits there until the
// test asks one (`session.getSandboxDialog`), a read neither the session nor the shell asks of itself, so no read of the
// host's own can release it early. The replay matches a `user` write by its type and maps the recorded uuid to the one
// the host minted, so the ring the host writes under its own uuid follows the recorded ring's rows.
const QSHEET = 'spikes/protocol-probe/fixtures/qsheet';
const sheetEvidence = (): Row[] => rowsOf(`${QSHEET}/qsheet-c5-m1-p8.jsonl`).filter((row) => row.seq === 11 || row.seq === 12);
const sheetHold = (): Row[] => {
  const reads = rowsOf('spikes/protocol-probe/fixtures/reads.jsonl');
  const requestId = '7a000000-0000-4000-8000-000000000002'; // the transport maps it to the host's
  const request = reads.find((r) => r.seq === 74)!;
  const answer = reads.find((r) => r.seq === 75)!;
  return [
    { ...request, frame: { ...request.frame, request_id: requestId } },
    { ...answer, frame: { ...answer.frame, response: { ...(answer.frame.response as Record<string, unknown>), request_id: requestId } } },
  ];
};
// The recording's rows with `insert`'s rows after the row of each named seq, renumbered in order.
function derived(path: string, insert: Map<number, Row[]>): Row[] {
  const rows = rowsOf(path).flatMap((row) => [row, ...(insert.get(row.seq) ?? [])]);
  return rows.map((row, i) => ({ ...row, seq: i + 1 }));
}

// W1 (`qsheet-c5-m1-w1`): the session's first prompt (seq 12) and its turn, the answer given while it ran (the meta rows
// 39 to 41) and, once the turn has completed (42), the ring (46), filled, whose turn ran the model once (63) and
// completed (64). The evidence goes before the first prompt, after the handshake's last row (10). The ring's turn holds
// after its start (49), so the test lands the answer in the record, as the tool did at that point, before the turn
// ends and the ringer reads the record's next table.
export const SHEET_RING_SESSION = 'd1a2047b-6e58-4177-9c66-8b1ba64ef301'; // W1's engine session
export function sheetRingJournal(dir: string, name: string): string {
  const insert = new Map<number, Row[]>([[10, sheetEvidence()], [49, sheetHold()]]);
  return writeJournal(dir, `${name}-sheet-ring`, derived(`${QSHEET}/qsheet-c5-m1-w1.jsonl`, insert));
}
