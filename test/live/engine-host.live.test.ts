// Requires an explicit scratch CLAUDE_CONFIG_DIR, including cases that only issue read controls: every launch writes a transcript.
// The live suite (C3 execution document, Acceptance item 3; M6): the pinned binary through ClaudeUsage's relay, in
// auto mode with the owner's setting sources, Sonnet, `--max-budget-usd 0.50` per process, one scratch git repository
// per case, run serially. Every case but M1 (a raw process) goes through the X2 surface the renderer uses (C1's host
// runtime serving registerEngineIpc; support/live-host.ts). Skipped, never failed, when the gate says so.
// `MAWS_LIVE=1 pnpm test:live`.
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { RequestAnswer } from '@shared/engine/answers';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { RELAY_URL } from '../../src/engine-host/launch';
import { ENGINE_VERSION } from '../support/engine-pin'; // W13: the live suite runs the fixtures' engine
import { exportFixture, frameInventory, LiveLedger, liveGate, liveSpec, scratchConfigHome, turnAttribution, withRawProcess, type LiveContext } from './support/live';
import { LiveHost } from './support/live-host';

const REPO_ROOT = resolve(__dirname, '../..');
const TURN_MS = 120_000;
const LONG_CASE_MS = 300_000;
const COST_CAP_USD = 5; // the owner's stop-and-report line for one run

interface StatusSection {
  title: string;
  rows: { label?: string; value: string }[];
}

type Kind = SessionEvent['kind'];
type Ev<K extends Kind> = Extract<SessionEvent, { kind: K }>;
const ofKind = <K extends Kind>(events: SessionEvent[], kind: K): Ev<K>[] => events.filter((e): e is Ev<K> => e.kind === kind);
const mainTurnsEnded = (events: SessionEvent[]) => ofKind(events, 'turn.ended').filter((e) => e.parentToolUseId === null && !e.isEchoReceipt);
const text = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));
const launchOf = (event: SessionEvent) => event.id.split(':')[1];

const ledger = new LiveLedger(COST_CAP_USD);
const subtypeSeen = new Map<string, string>(); // system subtype → first `journal:seq`
const typeSeen = new Map<string, string>();
const unknownFrames: string[] = [];
const misattributed: string[] = []; // reported, not asserted (the engine reorders prompts; see the M6 report)
const exports: string[] = [];
let gate: { skip: string } | LiveContext;

beforeAll(async () => {
  gate = await liveGate();
});

afterAll(() => {
  if ('skip' in gate) return;
  console.log(`   system subtypes observed: ${[...subtypeSeen].map(([s, at]) => `${s} (${at})`).join(', ')}`);
  console.log(`   frame types observed: ${[...typeSeen].map(([s, at]) => `${s} (${at})`).join(', ')}`);
  console.log(`   frame.unknown: ${unknownFrames.length === 0 ? 'none' : unknownFrames.join('; ')}`);
  console.log(`   turn attribution: ${misattributed.length === 0 ? 'every human turn closed by its own result' : misattributed.join('; ')}`);
  for (const line of exports) console.log(`   exported fixture: ${line}`);
  console.log(ledger.summary());
});

function live(ctx: TestContext): LiveContext {
  if ('skip' in gate) {
    console.log(`↓ ${gate.skip}`);
    ctx.skip(gate.skip);
  }
  ledger.assertUnderCap();
  return gate as LiveContext;
}

function readJournal(path: string): JournalRow[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => parseJournalRow(JSON.parse(line)));
}

// Books one launch's journal: cost, the frame inventory, and the path the acceptance asks every case to print.
// `sessionKey`: the engine session id, which a non-fork resume keeps (the ledger counts a session's cumulative figure once).
function book(label: string, journalPath: string, events: SessionEvent[], sessionKey: string): JournalRow[] {
  const rows = readJournal(journalPath);
  const { costUsd, turns } = ledger.add(label, journalPath, rows, sessionKey);
  const { systemSubtypes, types } = frameInventory(rows);
  for (const [subtype, seqs] of systemSubtypes) if (!subtypeSeen.has(subtype)) subtypeSeen.set(subtype, `${journalPath}:${seqs[0]}`);
  for (const [type, seqs] of types) if (!typeSeen.has(type)) typeSeen.set(type, `${journalPath}:${seqs[0]}`);
  for (const e of ofKind(events, 'frame.unknown')) unknownFrames.push(`${journalPath}:${e.seq} ${e.frameType}/${e.subtype}`);
  for (const line of turnAttribution(events)) misattributed.push(`${journalPath}: ${line}`);
  console.log(`   journal: ${journalPath} (total_cost_usd ${costUsd.toFixed(4)}, ${turns} turns)`);
  return rows;
}

// One host per case; at the end every launch it made is ended and booked, whatever the case's outcome.
// `host` is passed when a case needs its own (3.17's scratch config home).
async function withHost(ctx: LiveContext, label: string, fn: (host: LiveHost) => Promise<void>, host = new LiveHost({ userData: ctx.userData })): Promise<void> {
  try {
    await fn(host);
  } finally {
    await host.shutdown().catch((error: unknown) => console.log(`   shutdown failed: ${String(error)}`));
    const byPath = new Map<string, { events: SessionEvent[]; sessionKey: string }>();
    const ids = new Set(host.emitted.map((e) => (e.payload as { appSessionId?: string }).appSessionId).filter((id): id is string => typeof id === 'string'));
    for (const id of ids) {
      const events = host.events(id);
      for (const status of host.statuses(id)) {
        if (!byPath.has(status.journalPath)) byPath.set(status.journalPath, { events: events.filter((e) => launchOf(e) === status.launchId), sessionKey: status.engineSessionId ?? status.journalPath });
      }
    }
    for (const [path, { events, sessionKey }] of byPath) book(label, path, events, sessionKey);
  }
}

// The per-session view a case works with.
function sessionView(host: LiveHost, spec: LaunchSpec) {
  const id = spec.appSessionId;
  const events = () => host.events(id);
  const wait = <K extends Kind>(kind: K, what: string, pred: (e: Ev<K>) => boolean = () => true, ms = TURN_MS) =>
    host.waitFor(() => ofKind(events(), kind).find(pred), `${id} ${kind} ${what}`, ms);
  return {
    id,
    events,
    wait,
    waitTurns: (n: number, ms = TURN_MS) => host.waitFor(() => mainTurnsEnded(events())[n - 1], `${id} turn ${n} ended`, ms),
    send: (content: string) => host.call('session.send', { appSessionId: id, content }),
    status: () => host.status(id)!,
    journal: () => readJournal(host.status(id)!.journalPath),
    answer: (requestId: string, answer: RequestAnswer) => host.call('session.answer', { appSessionId: id, requestId, answer }),
  };
}

const outFrames = (rows: JournalRow[]) => rows.filter((r) => r.direction === 'out').map((r) => ({ seq: r.seq, frame: r.frame as Record<string, unknown> }));
const answerRow = (rows: JournalRow[], requestId: string) =>
  outFrames(rows).find((r) => r.frame.type === 'control_response' && (r.frame.response as { request_id?: string }).request_id === requestId);

describe('engine host live', () => {
  it('M1 initialize only, routed', async (ctx) => {
    const g = live(ctx);
    const spec = liveSpec(g.scratch());
    const { journalPath, rows } = await withRawProcess(g, spec, async (p) => {
      expect(p.plan.args).toContain('--session-id');
      expect(p.plan.env.ANTHROPIC_BASE_URL).toBe(RELAY_URL);

      const init = await p.request('initialize', { supportedDialogKinds: ['auto_mode_server_fallback', 'refusal_fallback_prompt'], perTaskStopAffordance: true }, 15_000);
      expect(init.subtype).toBe('success');
      const initResponse = (init as { response: Record<string, unknown> }).response;
      expect(initResponse.current_permission_mode).toBe('auto');
      expect(Array.isArray(initResponse.models)).toBe(true);
      expect(Array.isArray(initResponse.commands)).toBe(true);

      const status = await p.request('get_status', {}, 15_000);
      expect(status.subtype).toBe('success');
      const sections = (status as { response: { sections: StatusSection[] } }).response.sections;
      const session = sections.find((s) => s.title === 'Session');
      expect(session).toBeDefined();
      const baseUrl = session!.rows.find((r) => r.label === 'Anthropic base URL')?.value ?? null;
      console.log(`   get_status Anthropic base URL = ${baseUrl}`);
      expect(baseUrl).toBe(RELAY_URL);
      expect(session!.rows.find((r) => r.label === 'Session ID')?.value).toBe(spec.sessionId);
      expect(session!.rows.find((r) => r.label === 'Version')?.value).toBe(ENGINE_VERSION);
      const environment = sections.find((s) => s.title === 'Environment');
      expect(environment?.rows.find((r) => r.label === 'Auto mode server')?.value).toBe('Enabled');

      // No user frame was sent, so every `in` row is a control response or a startup system frame; no model turn ran.
      expect(p.rows.filter((r) => r.direction === 'out').every((r) => (r.frame as { type: string }).type === 'control_request')).toBe(true);
      expect(p.rows.some((r) => r.direction === 'in' && (r.frame as { type: string }).type === 'result')).toBe(false);
    });

    // The journal on disk: X8 rows with consecutive seq, the spawn meta row first, every frame in and out present.
    expect(journalPath).toContain(`/engine-host/journal/${spec.appSessionId}/`);
    const onDisk = readJournal(journalPath);
    expect(onDisk.map((r) => r.seq)).toEqual(rows.map((r) => r.seq));
    expect(onDisk[0]).toMatchObject({ seq: 1, direction: 'meta', frame: { event: 'spawn', args: expect.arrayContaining(['--session-id', spec.sessionId]) } });
    const outbound = onDisk.filter((r) => r.direction === 'out').map((r) => (r.frame as { request: { subtype: string } }).request.subtype);
    expect(outbound).toEqual(['initialize', 'get_status']);
    expect(onDisk.at(-1)).toMatchObject({ direction: 'meta', frame: { event: 'exit' } });
  });

  // The owner's user-level PreToolUse guardrail (~/.claude/hooks/bash-guardrail.sh) allows every non-destructive Bash
  // command, so pass 2's `touch granted.txt` never reaches a prompt under the real setting sources; a command the
  // guardrail defers on (`rm -rf` of a directory inside the scratch repository) takes the same default-mode path.
  it('3.9 session grant survives stop and resume', async (ctx) => {
    const g = live(ctx);
    await withHost(g, '3.9', async (host) => {
      const cwd = g.scratch();
      mkdirSync(join(cwd, 'granted-dir'));
      writeFileSync(join(cwd, 'granted-dir', 'x.txt'), 'x\n');
      const spec = liveSpec(cwd, { permissionMode: 'default' });
      await host.launch(spec);
      const s = sessionView(host, spec);
      await s.send('Use Bash to run exactly `rm -rf granted-dir` (nothing else), then reply DONE.');
      const ask = await s.wait('permission.requested', 'rm -rf granted-dir');
      console.log(`   permission.requested seq ${ask.seq} decisionReasonType ${ask.decisionReasonType} input ${JSON.stringify(ask.input)} suggestions ${JSON.stringify(ask.suggestions)}`);
      expect(ask.decisionReasonType).toBeNull();
      // hold the queue so the second ask waits for the resumed process
      await host.call('session.queue.setPaused', { appSessionId: s.id, paused: true });
      const queued = await s.send('Run exactly `rm -rf granted-dir` with Bash again now, even though you ran it before (nothing else), then reply DONE.');
      expect(queued.disposition).toBe('queued');
      expect(await s.answer(ask.requestId, { kind: 'permission', decision: 'allow', scope: 'session' })).toEqual({ outcome: 'delivered' });
      const wire = answerRow(s.journal(), ask.requestId)!;
      const updated = (wire.frame.response as { response: { updatedPermissions?: { rules: { ruleContent?: string }[] }[] } }).response.updatedPermissions;
      console.log(`   control_response seq ${wire.seq} updatedPermissions ${JSON.stringify(updated)}`);
      const ruleContent = updated?.[0]?.rules[0]?.ruleContent;
      expect(updated).toEqual([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent }], behavior: 'allow', destination: 'session' }]);
      expect(ruleContent).toMatch(/^rm -rf granted-dir/);
      const grant = `Bash(${ruleContent})`;
      await host.waitFor(() => s.status().grants.length > 0, 'the grant', 5_000);
      expect(s.status().grants).toEqual([grant]);
      await s.waitTurns(1);

      const stopped = await host.call('session.stop', { appSessionId: s.id, reason: 'stop' });
      const exited = await s.wait('process.exited', 'stop', () => true, 10_000);
      console.log(`   stop ${JSON.stringify(stopped)}; process.exited seq ${exited.seq} reason ${exited.reason}`);
      expect(exited.reason).toBe('stop');

      const resumeSpec: LaunchSpec = { ...spec, sessionId: null, resume: { sessionId: spec.sessionId!, fork: false } };
      const { status } = await host.launch(resumeSpec);
      const launch2 = status.launchId;
      const reconnects = ofKind(s.events(), 'session.reconnect').filter((e) => launchOf(e) === launch2);
      console.log(`   session.reconnect ${reconnects.map((e) => `${e.seq}:${e.phase}`).join(', ')}`);
      expect(reconnects.map((e) => e.phase)).toEqual(['attempting', 'reconnected']);
      const list = await host.call('session.queue.list', { appSessionId: s.id });
      console.log(`   queue.list ${JSON.stringify(list.entries.map((e) => [e.queueId, e.state]))} paused ${list.paused}`);
      expect(list.entries.map((e) => e.queueId)).toEqual([queued.queueId]);
      const rows2 = readJournal(status.journalPath);
      const outs = outFrames(rows2);
      const apply = outs.find((r) => (r.frame.request as { subtype?: string } | undefined)?.subtype === 'apply_flag_settings')!;
      const firstUser = outs.find((r) => r.frame.type === 'user');
      console.log(`   apply_flag_settings seq ${apply.seq}: ${JSON.stringify(apply.frame.request)}; first user frame ${firstUser ? `seq ${firstUser.seq}` : 'none yet'}`);
      expect(apply.frame.request).toEqual({ subtype: 'apply_flag_settings', settings: { permissions: { allow: [grant] } } });
      expect(firstUser).toBeUndefined();
      const rules = await host.call('session.listPermissionRules', { appSessionId: s.id });
      const rule = (rules.state.rules as { rule: string; source: string }[]).find((r) => r.rule === grant);
      console.log(`   listPermissionRules ${JSON.stringify(rule)}`);
      expect(rule).toMatchObject({ source: 'flagSettings' });

      await host.call('session.queue.setPaused', { appSessionId: s.id, paused: false });
      const ended = await host.waitFor(() => mainTurnsEnded(s.events()).find((t) => launchOf(t) === launch2), 'the resumed turn', TURN_MS);
      const inLaunch2 = s.events().filter((e) => launchOf(e) === launch2);
      const bash = ofKind(inLaunch2, 'tool.use').filter((e) => e.toolName === 'Bash');
      console.log(`   resumed turn.ended seq ${ended.seq}; Bash uses ${bash.map((e) => JSON.stringify(e.input)).join(', ')}; permission.requested ${ofKind(inLaunch2, 'permission.requested').length}`);
      expect(bash.length).toBeGreaterThan(0);
      expect(ofKind(inLaunch2, 'permission.requested')).toEqual([]);
    });
  }, LONG_CASE_MS);

  it('3.11 rewind the conversation', async (ctx) => {
    const g = live(ctx);
    await withHost(g, '3.11', async (host) => {
      const spec = liveSpec(g.scratch());
      await host.launch(spec);
      const s = sessionView(host, spec);
      await s.send('Remember the word APPLE. Reply OK.');
      await s.waitTurns(1);
      const second = await s.send('Also remember the word BANANA. Reply OK.');
      await s.waitTurns(2);
      const out = await host.call('session.rewind', { appSessionId: s.id, targetMessageUuid: second.messageUuid!, lastSeenMessageUuid: second.messageUuid!, files: false });
      const boundary = await s.wait('boundary.rewind', 'the boundary', () => true, 5_000);
      console.log(`   RewindOutcome ${JSON.stringify(out)}; boundary.rewind seq ${boundary.seq} target ${boundary.targetMessageUuid}`);
      expect(out).toMatchObject({ rewound: true, prefillText: 'Also remember the word BANANA. Reply OK.' });
      expect(boundary.targetMessageUuid).toBe(second.messageUuid);
      await s.send('List every word I asked you to remember. Reply with only the words, comma separated.');
      const third = await s.waitTurns(3);
      console.log(`   turn 3 seq ${third.seq} ${JSON.stringify(third.resultText)}`);
      expect(third.resultText).toContain('APPLE');
      expect(third.resultText).not.toContain('BANANA');
    });
  }, LONG_CASE_MS);

  it('3.12 rewind with file checkpointing', async (ctx) => {
    const g = live(ctx);
    const variant = process.env.MAWS_LIVE_CHECKPOINT_SETTING === '1';
    let journalPath = '';
    let finding: string | null = null;
    await withHost(g, '3.12', async (host) => {
      const cwd = g.scratch();
      const spec = liveSpec(cwd, { extraSettings: variant ? { fileCheckpointingEnabled: true } : null });
      const { status } = await host.launch(spec);
      journalPath = status.journalPath;
      const s = sessionView(host, spec);
      await s.send('Use the Write tool to create notes.txt containing exactly the word ALPHA.');
      await s.waitTurns(1);
      const second = await s.send('Use the Edit tool to change notes.txt so it says BETA instead of ALPHA.');
      await s.waitTurns(2);
      const notes = join(realpathSync(cwd), 'notes.txt');
      console.log(`   notes.txt before the rewind: ${JSON.stringify(readFileSync(notes, 'utf8'))}`);
      const dry = await host.call('session.rewindFiles', { appSessionId: s.id, userMessageUuid: second.messageUuid!, dryRun: true });
      console.log(`   rewindFiles dry run ${JSON.stringify(dry)}${variant ? ' (fileCheckpointingEnabled variant)' : ''}`);
      if (!dry.enabled) {
        finding = `rewind_files dry run answered ${JSON.stringify(dry.message)}${variant ? ' with fileCheckpointingEnabled: true as well' : ''}`;
        return;
      }
      expect(dry).toEqual({ ok: true, enabled: true, message: null, dryRun: true, changedFiles: [notes], insertions: 1, deletions: 1, skippedLinks: null });
      const out = await host.call('session.rewind', { appSessionId: s.id, targetMessageUuid: second.messageUuid!, lastSeenMessageUuid: second.messageUuid!, files: true });
      const boundary = await s.wait('boundary.rewind', 'the boundary', () => true, 5_000);
      const onDisk = readFileSync(notes, 'utf8');
      console.log(`   RewindOutcome ${JSON.stringify(out)}; boundary.rewind seq ${boundary.seq}; notes.txt now ${JSON.stringify(onDisk)}`);
      expect(out).toMatchObject({ rewound: true, files: { canRewind: true, skippedLinks: 0, error: null } });
      expect(onDisk.trim()).toBe('ALPHA');
    });
    if (finding) {
      console.log(`   [finding] ${finding}`);
      ctx.skip(finding);
      return;
    }
    exportTo('rewind-files', journalPath, g);
  }, LONG_CASE_MS);

  it('3.17 every structured read', async (ctx) => {
    const g = live(ctx);
    await withHost(g, '3.17', async (host) => {
      const cwd = g.scratch();
      const spec = liveSpec(cwd);
      await host.launch(spec);
      const id = spec.appSessionId;
      const reads = [
        ['session.getUsage', {}], ['session.getContextUsage', { detail: 'summary' }], ['session.getSettings', {}], ['session.listPermissionRules', {}],
        ['session.getHooksListing', {}], ['session.getMemoryDialog', {}], ['session.getSkillsDialog', {}], ['session.getSandboxDialog', {}],
        ['session.getWorkspaceDiff', {}], ['session.exportConversation', {}], ['session.getStatus', {}], ['session.mcpStatus', {}],
        ['session.listModels', {}], ['session.getSessionCost', {}], ['session.getBinaryVersion', {}],
      ] as const;
      const answers = new Map<string, unknown>();
      for (const [name, extra] of reads) {
        const res = await host.callRaw(name, { appSessionId: id, ...extra } as never);
        console.log(`   ${name}: ${res.ok ? 'ok' : `error ${JSON.stringify(res.error)}`} in ${res.ms} ms`);
        expect(res.ok, name).toBe(true);
        expect(res.ms).toBeLessThan(8_000);
        if (res.ok) answers.set(name, res.value);
      }
      const settings = answers.get('session.getSettings') as { effective: { dialogExpiry?: unknown } };
      expect(settings.effective.dialogExpiry).toBe('never');
      const models = (answers.get('session.listModels') as { models: { value: string; supportsAutoMode?: unknown }[] }).models;
      console.log(`   listModels supportsAutoMode: ${models.map((m) => `${m.value}=${String(m.supportsAutoMode)}`).join(', ')}`);
      // the wire omits the flag where auto mode is unsupported (haiku here, as in pass2/auto-routed seq 143 models[4])
      for (const m of models) expect(['boolean', 'undefined'], m.value).toContain(typeof m.supportsAutoMode);
      expect(models.find((m) => m.value === 'sonnet')?.supportsAutoMode).toBe(true);
      expect(answers.get('session.getBinaryVersion')).toMatchObject({ version: ENGINE_VERSION });
      console.log(`   getSessionCost ${JSON.stringify(answers.get('session.getSessionCost'))}`);
      console.log(`   getWorkspaceDiff ${JSON.stringify(answers.get('session.getWorkspaceDiff')).slice(0, 300)}`);
    });
    // `set_cwd` with trust records the directory as trusted in the config home's `.claude.json`: it persists, so it runs
    // under a scratch config home only (M6 review; the coordinator's live-acceptance rule). No model turn.
    await withHost(g, '3.17 (set_cwd trust, scratch home)', async (host) => {
      const cwd = g.scratch();
      const spec = liveSpec(cwd);
      await host.launch(spec);
      const sub = join(realpathSync(cwd), 'sub');
      mkdirSync(sub);
      const res = await host.callRaw('session.setCwd', { appSessionId: spec.appSessionId, path: sub, trust: { accepted: true, directory: sub } });
      console.log(`   observe session.setCwd (scratch home) → ${JSON.stringify(res.ok ? res.value : res.error)}`);
      expect(res).toMatchObject({ ok: true, value: { status: 'ok', cwd: sub } });
    }, new LiveHost({ userData: g.userData, configHome: scratchConfigHome(), controls: ['set_cwd:trust'] }));
  });

  it('3.19 MCP elicitation round trip', async (ctx) => {
    const g = live(ctx);
    await withHost(g, '3.19', async (host) => {
      const server = join(REPO_ROOT, 'spikes/protocol-probe/scenarios/pass2/elicit-mcp-server.mjs');
      const spec = liveSpec(g.scratch(), { mcpConfig: { mcpServers: { 'maws-elicit': { type: 'stdio', command: process.execPath, args: [server] } } } });
      await host.launch(spec, 30_000);
      const s = sessionView(host, spec);
      await s.send('Call the mcp__maws-elicit__ask_color tool once, then reply with the color it returned.');
      const first = await host.waitFor<Ev<'elicitation.requested'> | Ev<'permission.requested'>>(() => ofKind(s.events(), 'elicitation.requested')[0] ?? ofKind(s.events(), 'permission.requested')[0], 'the elicitation', TURN_MS);
      if (first.kind === 'permission.requested') {
        console.log(`   the MCP call asked permission first (seq ${first.seq}, ${first.decisionReasonType}); allowing once`);
        await s.answer(first.requestId, { kind: 'permission', decision: 'allow', scope: 'once' });
      }
      const elicitation = await s.wait('elicitation.requested', 'the form');
      expect(elicitation.mode).toBe('form');
      expect(await s.answer(elicitation.requestId, { kind: 'elicitation', action: 'accept', content: { color: 'teal' } })).toEqual({ outcome: 'delivered' });
      const result = await s.wait('tool.result', 'the MCP result', (e) => text(e.content).includes('teal'));
      console.log(`   elicitation.requested seq ${elicitation.seq} mode ${elicitation.mode} server ${elicitation.mcpServerName}; tool.result seq ${result.seq} ${text(result.content).slice(0, 120)}`);
      await s.waitTurns(1);
    });
  }, LONG_CASE_MS);
});

// A live journal as a pass-3 fixture candidate: redacted, provenance first, written under the run's userData for a
// look by eye before it is copied into spikes/protocol-probe/fixtures/pass3/.
function exportTo(name: string, journalPath: string, ctx: LiveContext): void {
  if (!journalPath) return;
  const dir = join(ctx.userData, 'exports');
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, `${name}.jsonl`);
  writeFileSync(dest, exportFixture(readFileSync(journalPath, 'utf8')));
  exports.push(`${name}: ${dest} (from ${journalPath}; ${readdirSync(dir).length} exported so far)`);
}
