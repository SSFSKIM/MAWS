// An invented project to picture the cards of the right sidebar on (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md):
// four sessions of `acme`, told as the approved picture tells them (mockups/right-panel.html), each played by the replayed
// engine from a journal built here, whose frames carry the times of the story so that a card says "19m" or "took 14m"
// without a wait. The pull requests are those of a stand-in `gh` (test/support/fake-github.ts), the tasks for the person
// those of a stand-in board (test/support/fake-sminos-board.mjs). Nothing here reaches GitHub, an engine or a real sminos.
//
//   const scene = cardsScene();
//   const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
//   await scene.open(maws.page);        // the project, then every session, each played up to where its story stands
//   scene.offline(true);                // GitHub stops answering
//   scene.stop();
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import { github, pull, repository, type FakeCheck, type FakePull, type FakeState } from '../../test/support/fake-github';
import { isolatedGitEnv } from '../../test/support/git-env';
import { installedStandIn } from '../../test/support/task-board-records';
import { addProjects, seedAttentionProfile, type AttentionProfile, type SeedSession } from './attention-profile';
import { invoke, launchReady, value } from './c7-replay';
import { REPO_ROOT } from './launch';
import { clearToasts } from './maws-tools';
import { directStatus, PRELUDE_STATUS_ANSWER } from './side-replay';

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const REPOSITORY = 'fernhill/acme';
const WINDOW = 550_000; // the context window every session of the scene reports

export const WORKING = 'Fix the nightly import';
export const NEEDS = 'Release 2.4';
export const FINISHED = 'Ship the import fix';
export const QUIET = 'Compare the date parsers';
export const GONE = 'Try the old importer';
export const HELPER = 'suite-runner';

const SESSIONS: SeedSession[] = [
  { project: 'acme', title: WORKING, standing: 'open', ago: 62 * MIN, says: 'Give me a night of files to look at.' },
  { project: 'acme', title: NEEDS, standing: 'open', ago: 9 * MIN, says: 'Version 2.4 holds the import fix and the new export name. Say when you want it out.' },
  { project: 'acme', title: FINISHED, standing: 'open', ago: 28 * MIN, says: 'The fix is ready to go up.' },
  { project: 'acme', title: QUIET, standing: 'open', ago: 40 * MIN, says: 'There are two date parsers worth trying.' },
  { project: 'acme', title: HELPER, standing: 'runs', ago: 1 * MIN },
  { project: '/acme-old-importer', title: GONE, standing: 'open', ago: 3 * HOUR, says: 'It fails on the first row.' },
];

type Frame = Record<string, unknown>;
interface Row { seq: number; direction: string; at: string; frame: Frame }
const recorded = (path: string): Row[] => readFileSync(join(REPO_ROOT, path), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row);
const frameOf = (path: string, seq: number): Frame => recorded(path).find((row) => row.seq === seq)!.frame;
const FIXTURES = 'spikes/protocol-probe/fixtures';

interface Agent { id: string; toolUse: string; what: string; began: number }

/** A journal of one session, told by the clock of its story: `ago` moves it, and every frame of the engine's is dated by it. */
export class Story {
  private readonly rows: Row[];
  private clock: number;
  private minted = 0;
  private begun = false;
  private asked = 0; // when the turn began
  private last = ''; // the last words said in it
  private readonly running = new Map<string, Frame>(); // the background tasks the engine lists
  private readonly waiting = new Set<string>();

  constructor(private readonly session: string, private readonly cwd: string, private readonly now = Date.now()) {
    this.clock = now;
    this.rows = recorded('test/fixtures/engine/replay-handshake.jsonl').map((row) => (row.seq === PRELUDE_STATUS_ANSWER ? { ...row, frame: directStatus(row.frame) } : row)); // it reaches Anthropic itself, so no relay is missed
  }

  ago(ms: number): this {
    this.clock = this.now - ms;
    return this;
  }
  private id(): string {
    this.minted += 1;
    return `${this.session.slice(0, 8)}-0000-4000-8000-${String(this.minted).padStart(12, '0')}`;
  }
  private put(direction: 'in' | 'out', frame: Frame): void {
    this.rows.push({ seq: this.rows.at(-1)!.seq + 1, direction, at: new Date(this.clock).toISOString(), frame });
  }
  engine(frame: Frame): void {
    this.put('in', { uuid: this.id(), session_id: this.session, timestamp: new Date(this.clock).toISOString(), ...frame });
  }
  host(frame: Frame): void {
    this.put('out', frame);
  }
  private system(subtype: string, fields: Frame): void {
    this.engine({ type: 'system', subtype, ...fields });
  }

  /** How full the context is, asked by the host once the session is ready and after each turn. */
  context(percent: number): void {
    const request = this.id();
    const answer = structuredClone(frameOf(`${FIXTURES}/pass3/context-sample.jsonl`, 53)) as { response: Frame & { response: Frame } };
    const totalTokens = Math.round((WINDOW * percent) / 100);
    answer.response.request_id = request;
    Object.assign(answer.response.response, {
      totalTokens, maxTokens: WINDOW, rawMaxTokens: WINDOW, percentage: percent, model: 'claude-opus-5-5', apiUsage: null, gridRows: [], autoCompactThreshold: 517_000,
      categories: [
        { name: 'System prompt', tokens: 7_000, color: 'promptBorder', kind: 'used' }, { name: 'System tools', tokens: 22_000, color: 'inactive', kind: 'used' },
        { name: 'Memory files', tokens: 9_000, color: 'claude', kind: 'used' }, { name: 'Skills', tokens: 4_000, color: 'warning', kind: 'used' },
        { name: 'Messages', tokens: totalTokens - 42_000, color: 'purple_FOR_SUBAGENTS_ONLY', kind: 'used' }, { name: 'Free space', tokens: WINDOW - totalTokens, color: 'promptBorder', kind: 'free' },
      ],
    });
    this.host({ type: 'control_request', request_id: request, request: { subtype: 'get_context_usage', detail: 'summary' } });
    this.put('in', answer);
  }

  /** The replay waits here for the message the scene sends. */
  prompt(): string {
    const uuid = this.id();
    this.host({ type: 'user', uuid, message: { role: 'user', content: '(sent by the scene)' }, parent_tool_use_id: null, origin: { kind: 'human' } });
    this.engine({ type: 'command_lifecycle', command_uuid: uuid, state: 'started' });
    this.asked = this.clock;
    this.system('session_state_changed', { state: 'running' });
    if (!this.begun) {
      this.begun = true;
      this.engine({ ...frameOf(`${FIXTURES}/pass2/auto-routed.jsonl`, 9), cwd: this.cwd, session_id: this.session, model: 'claude-opus-5-5', permissionMode: 'default', uuid: this.id(), memory_paths: {}, messaging_socket_path: '' });
    }
    return uuid;
  }
  end(prompt: string, percent: number): void {
    this.engine({ ...frameOf(`${FIXTURES}/pass2/bash-context-echoed.jsonl`, 30), session_id: this.session, uuid: this.id(), timestamp: new Date(this.clock).toISOString(), user_message_uuid: prompt, user_message_uuids: [prompt], result: this.last, duration_ms: this.clock - this.asked });
    this.engine({ type: 'command_lifecycle', command_uuid: prompt, state: 'completed' });
    this.system('session_state_changed', { state: 'idle' });
    this.context(percent);
  }

  private assistant(content: Frame, parent: string | null): void {
    this.engine({
      type: 'assistant', parent_tool_use_id: parent,
      message: { model: 'claude-opus-5-5', id: `msg_${this.id().replaceAll('-', '')}`, type: 'message', role: 'assistant', content: [content], stop_reason: null, stop_sequence: null, usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 8, service_tier: 'standard' } },
    });
  }
  say(text: string): void {
    this.last = text;
    this.assistant({ type: 'text', text }, null);
  }
  /** A call that has not answered; `parent`, the call of the agent that makes it. */
  call(name: string, input: Frame, parent: string | null = null): string {
    const id = `toolu_${this.id().replaceAll('-', '')}`;
    this.assistant({ type: 'tool_use', id, name, input }, parent);
    return id;
  }
  answer(call: string, text: string, structured: unknown = text, failed = false, parent: string | null = null): void {
    this.engine({ type: 'user', parent_tool_use_id: parent, message: { role: 'user', content: [{ tool_use_id: call, type: 'tool_result', content: text, is_error: failed }] }, tool_use_result: structured });
  }
  tell(text: string): void {
    this.answer(this.call('mcp__to-human__message', { text }), 'sent');
  }
  run(command: string, description: string, output: string, failed = false): void {
    this.answer(this.call('Bash', { command, description }), output, failed ? `Error: ${output}` : { stdout: output, stderr: '', interrupted: false, isImage: false, noOutputExpected: false }, failed);
  }
  read(path: string, content: string): void {
    this.answer(this.call('Read', { file_path: path }), content, { type: 'text', file: { filePath: path, content, numLines: content.split('\n').length, startLine: 1, totalLines: content.split('\n').length } });
  }
  write(path: string, content: string): void {
    this.answer(this.call('Write', { file_path: path, content }), `File created successfully at: ${path}`, { type: 'create', filePath: path, content, structuredPatch: [], originalFile: null, userModified: false });
  }
  hand(path: string, caption: string): void {
    this.answer(this.call('SendUserFile', { files: [path], caption }), 'Sent 1 file to the user.');
  }
  /** A page made through MAWS's own tool, which the host answers: it is dated when it is made, now. */
  page(id: string, title: string, content: string): void {
    const call = this.call('mcp__maws__artifact_create', { id, content, title });
    const request = this.id();
    this.put('in', { type: 'control_request', request_id: request, request: { subtype: 'mcp_message', server_name: 'maws', message: { method: 'tools/call', params: { name: 'artifact_create', arguments: { id, content, title }, _meta: { 'claudecode/toolUseId': call, progressToken: 4 } }, jsonrpc: '2.0', id: 4 } } });
    this.host({ type: 'control_response', response: { subtype: 'success', request_id: request, response: { mcp_response: { jsonrpc: '2.0', id: 4, result: { content: [] } } } } });
    this.answer(call, JSON.stringify({ status: 'created', id, version: 1, title }));
  }
  published(number: number): void {
    this.system('code_change_published', { provider: 'github', action: 'created', repo: REPOSITORY, identifier: String(number), url: `https://github.com/${REPOSITORY}/pull/${number}` });
  }
  schedule(cron: string, words: string, prompt: string): void {
    const text = `Scheduled recurring job 5d0c41ab (${words}). Session-only (not written to disk, dies when Claude exits). Auto-expires after 7 days. Use CronDelete to cancel sooner.`;
    this.answer(this.call('CronCreate', { cron, prompt, recurring: true }), text, { id: '5d0c41ab', humanSchedule: words, recurring: true, durable: false });
  }

  private listing(): void {
    this.system('background_tasks_changed', { tasks: [...this.running.values()], ...(this.waiting.size > 0 && { waiting_task_ids: [...this.waiting] }) });
  }
  private ends(id: string, toolUse: string, status: 'completed' | 'failed', summary: string, output: string, usage: Frame = {}): void {
    this.running.delete(id);
    this.system('task_updated', { task_id: id, patch: { status, end_time: this.clock } });
    this.system('task_notification', { task_id: id, tool_use_id: toolUse, status, output_file: output, summary, ...usage });
    this.listing();
  }
  /** A command left running; `by`, the agent that started it. Answers with what ends it. */
  background(id: string, command: string, output: string, by: Agent | null = null): (status: 'completed' | 'failed', summary: string) => void {
    const call = this.call('Bash', { command, description: command, run_in_background: true }, by?.toolUse ?? null);
    const task = { task_id: id, task_type: 'local_bash', description: command, ...(by !== null && { parent_task_id: by.id }) };
    this.running.set(id, task);
    this.listing();
    this.system('task_started', { ...task, tool_use_id: call, is_backgrounded: true });
    this.answer(call, `Command running in background with ID: ${id}. Output is being written to: ${output}. You will be notified when it completes.`, { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: id }, false, by?.toolUse ?? null);
    return (status, summary) => this.ends(id, call, status, summary, output);
  }
  /** An agent, `under` the one that started it. */
  agent(id: string, what: string, under: Agent | null = null): Agent {
    const input = { description: what, subagent_type: 'general-purpose', prompt: `${what}, and report what you find.` };
    const toolUse = this.call('Agent', input, under?.toolUse ?? null);
    this.running.set(id, { task_id: id, task_type: 'local_agent', description: what });
    this.listing();
    this.system('task_started', { task_id: id, tool_use_id: toolUse, description: what, subagent_type: 'general-purpose', is_backgrounded: true, spawn_depth: under === null ? 1 : 2, task_type: 'local_agent', prompt: input.prompt });
    this.answer(toolUse, `Async agent launched successfully.\nagentId: ${id}`, { isAsync: true, status: 'async_launched', agentId: id, description: what, prompt: input.prompt }, false, under?.toolUse ?? null);
    return { id, toolUse, what, began: this.clock };
  }
  does(agent: Agent, what: string, tool: string): void {
    this.system('task_progress', { task_id: agent.id, tool_use_id: agent.toolUse, description: what, subagent_type: 'general-purpose', usage: { total_tokens: 18_400, tool_uses: 6, duration_ms: this.clock - agent.began }, last_tool_name: tool });
  }
  reports(agent: Agent, summary: string, how: 'over' | 'waits' = 'over'): void {
    if (how === 'waits') this.waiting.add(agent.id);
    this.ends(agent.id, agent.toolUse, 'completed', summary, '', { usage: { total_tokens: 24_000, tool_uses: 9, duration_ms: this.clock - agent.began } });
  }
  /** A call that needs the person's answer, of the session's own or of an agent's; nothing after it answers it. */
  asks(command: string, description: string, by: Agent | null = null): void {
    const call = this.call('Bash', { command, description }, by?.toolUse ?? null);
    this.put('in', { type: 'control_request', timestamp: new Date(this.clock).toISOString(), request_id: this.id(), request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command, description }, description, permission_suggestions: [], tool_use_id: call, ...(by !== null && { agent_id: by.id }) } });
    this.system('session_state_changed', { state: 'requires_action' });
  }

  save(path: string): string {
    this.host({ type: 'user', uuid: this.id(), message: { role: 'user', content: '(never sent)' }, parent_tool_use_id: null, origin: { kind: 'human' } }); // the replay waits on it
    writeFileSync(path, this.rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    return path;
  }
}

/** Where a command's output is read from: the engine's store alone is (`src/engine-host/fs/artifacts.ts`). */
interface Places { cwd: string; output(id: string): string }

const LONG_RELEASE = `set -euo pipefail
version=$(node -p "require('./package.json').version")
npm run build -- --release "$version"
npm run changelog -- --from v2.3 --to "$version" > docs/release-2.4.md
for target in macos linux windows; do
  npm run package -- --target "$target" --out "dist/$target"
  shasum -a 256 "dist/$target"/* >> dist/checksums.txt
done
gh release create "v$version" dist/*/* --title "Acme $version" --notes-file docs/release-2.4.md
npm run announce -- --channel releases --version "$version"`;

const TIMING = '<!doctype html><title>Import timing, before and after</title><style>body{font:16px system-ui;margin:32px;max-width:560px}table{border-collapse:collapse}td,th{padding:6px 16px 6px 0;text-align:left}</style><h1>Import timing, before and after</h1><p>Three nights of the import, on the same 48,000 rows.</p><table><tr><th></th><th>Before</th><th>After</th></tr><tr><td>Rows kept</td><td>47,212</td><td>48,000</td></tr><tr><td>Time</td><td>41 s</td><td>43 s</td></tr></table>';

/** In a turn: three agents, one of them waiting for its own command, results, five pull requests, a watch and a schedule. */
export function working(session: string, { cwd, output }: Places, now?: number): { story: Story; prompts: string[] } {
  const story = new Story(session, cwd, now);
  story.context(12);

  story.ago(58 * MIN);
  const first = story.prompt();
  story.say('I’ll map the import first, then look at last night’s files.');
  const early = [story.agent('a00000000000000e1', 'Map the import code'), story.agent('a00000000000000e2', 'List last night’s files'), story.agent('a00000000000000e3', 'Read the old reports'), story.agent('a00000000000000e4', 'Compare two date parsers')];
  story.ago(52 * MIN);
  const found = ['Four stages, one of them filters rows', '31 files, 9 with rows that have no date', 'The first report is from May', 'Both read every sample alike'];
  early.forEach((agent, i) => story.reports(agent, found[i]!));
  for (const number of [205, 207, 209]) story.published(number);
  story.write(join(cwd, 'docs/import-notes.md'), '# Notes on the import\n\nFour stages. The second one drops rows with no date.\n');
  story.ago(48 * MIN);
  story.write(join(cwd, 'docs/rows-lost.csv'), 'file,rows\nmonday.csv,31\ntuesday.csv,12\n');
  story.ago(46 * MIN);
  story.say('The second stage drops every row with an empty date. Nothing says so in the log.');
  story.end(first, 38);

  story.ago(24 * MIN);
  const second = story.prompt();
  story.published(212);
  story.background('bimport01', 'npm test --watch', output('bimport01'));
  const dates = story.agent('a00000000000000f1', 'Research date handling');
  story.ago(21 * MIN);
  const lint = story.background('blint0001', 'npm run lint', output('blint0001'));
  story.ago(20 * MIN);
  lint('completed', 'Background command "npm run lint" completed (exit code 0)');
  story.reports(dates, 'Two pages are safe to follow; both keep the row and leave the date empty');
  const study = story.agent('a00000000000000f2', 'Study the export');
  story.ago(18 * MIN);
  story.hand(join(cwd, 'docs/no-date-rows.png'), 'The rows with no date, before and after');
  const samples = story.background('bsample01', 'npm run sample-rows', output('bsample01'));
  story.ago(16 * MIN);
  samples('completed', 'Background command "npm run sample-rows" completed (exit code 0)');
  story.write(join(cwd, 'docs/export-findings.md'), '# What the export does with an empty date\n\nIt writes an empty cell, which the import then dropped.\n');
  story.background('bexport01', 'npm run export -- --full', output('bexport01'), study);
  story.reports(study, 'Started the full export', 'waits');
  story.published(214);
  story.schedule(cronIn(now ?? Date.now(), 40), 'Every day', 'Check the nightly import');
  story.ago(14 * MIN);
  story.say('The rows are kept now, and the table shows them.');
  story.end(second, 57);

  story.ago(4 * MIN + 12 * SEC);
  story.prompt();
  story.say('I’ll have the parser read once more while the tests run.');
  story.ago(4 * MIN);
  const review = story.agent('a0000000000000101', 'Review the parser');
  const time = story.agent('a0000000000000102', 'Time the import on last month’s files');
  story.ago(3 * MIN);
  const types = story.agent('a0000000000000103', 'Check the types', review);
  story.ago(2 * MIN + 30 * SEC);
  const edges = story.agent('a0000000000000104', 'Check edge dates', review);
  story.does(edges, 'Running a test', 'Bash');
  story.reports(types, 'No findings');
  story.ago(2 * MIN);
  story.page('import-timing', 'Import timing, before and after', TIMING);
  story.does(review, 'Reading table.test.tsx', 'Read');
  story.tell('The import dropped rows with an empty date. I fixed it and asked planner about the export.');
  story.ago(40 * SEC);
  story.does(time, 'Timing 12 of 31 files', 'Bash');
  story.call('Bash', { command: 'npm test', description: 'Running the tests' });
  story.ago(0);
  story.does(edges, 'Running a test', 'Bash');
  return { story, prompts: ['Find out why the nightly import loses rows.', 'Fix it, and check what the export does with the same rows.', 'Good. Have the parser reviewed once more, and time it on last month’s files.'] };
}

/** In a turn, held by two requests: one drawn whole, one of an agent's too long for a card. */
export function needs(session: string, { cwd }: Places, now?: number): { story: Story; prompts: string[] } {
  const story = new Story(session, cwd, now);
  story.context(9);
  story.ago(6 * MIN);
  story.prompt();
  story.say('I’ll check the notes and build the packages, then push the release branch.');
  const notes = story.agent('a0000000000000201', 'Check the release notes');
  const build = story.agent('a0000000000000202', 'Build the packages');
  story.ago(3 * MIN);
  story.reports(notes, 'Nothing is missing');
  story.write(join(cwd, 'docs/release-2.4.md'), '# Acme 2.4\n\nRows with an empty date are kept.\n');
  story.ago(2 * MIN);
  story.asks(LONG_RELEASE, 'Build, package and publish release 2.4', build);
  story.ago(1 * MIN);
  story.run('git log --oneline v2.3..', 'List what goes into the release', '4c1e0aa Keep rows with an empty date\n9b2f713 Name the export file');
  story.asks('git push origin release/2.4', 'Push the release branch');
  return { story, prompts: ['Release 2.4 with the import fix in it.'] };
}

/** Over, twelve minutes ago: what it says, a command that failed in it, and one left running that failed too. */
export function finished(session: string, { cwd, output }: Places, now?: number): { story: Story; prompts: string[] } {
  const story = new Story(session, cwd, now);
  story.context(9);
  story.ago(26 * MIN);
  const prompt = story.prompt();
  story.say('I’ll open the pull request and have it checked from three sides.');
  story.published(203);
  story.published(217);
  const names = ['Review the parser', 'Study the export', 'Research date handling', 'Read the release steps', 'Check the types', 'Check edge dates', 'Look for other filters', 'Try the import on a copy'];
  const agents = names.map((name, i) => story.agent(`a000000000000030${i}`, name));
  story.ago(20 * MIN);
  const reports = ['No findings', 'It writes an empty cell', 'Two pages are safe to follow', 'Signing comes last', 'No findings', 'Three more cases, all kept', 'None', 'All 48,000 rows are there'];
  agents.forEach((agent, i) => story.reports(agent, reports[i]!));
  story.write(join(cwd, 'docs/export-findings.md'), '# What the export does with an empty date\n');
  story.hand(join(cwd, 'docs/no-date-rows.png'), 'The rows with no date, before and after');
  story.write(join(cwd, 'docs/release-steps.md'), '# Release steps\n');
  story.published(221);
  story.ago(16 * MIN);
  const size = story.background('bsize0001', 'npm run bundle-size', output('bsize0001'));
  story.ago(14 * MIN);
  size('failed', 'Background command "npm run bundle-size" failed with exit code 1');
  story.run('npm run sign -- --release', 'Sign the release build', 'Exit code 1\nerror: the certificate expired on 20 December', true);
  story.ago(12 * MIN);
  story.say('The fix is in pull request #221 and the export is fixed too. The release build can’t be signed until the certificate is renewed.');
  story.end(prompt, 71);
  return { story, prompts: ['Ship the import fix, export and all.'] };
}

/** Over, with nothing made, no agent and no command, but one pull request, which GitHub is asked about first when it is away. */
export function quiet(session: string, { cwd }: Places, now?: number): { story: Story; prompts: string[] } {
  const story = new Story(session, cwd, now);
  story.context(6);
  story.ago(36 * MIN);
  const prompt = story.prompt();
  story.published(190);
  story.read(join(cwd, 'src/parse-rows.ts'), 'export const parseRows = (text: string) => text.split("\\n");');
  story.ago(34 * MIN);
  story.say('The two parsers read every sample alike, so I would keep the one we have.');
  story.end(prompt, 8);
  return { story, prompts: ['Is the other date parser any better than ours?'] };
}

/** A daily schedule whose next run is `minutes` from `now`. */
function cronIn(now: number, minutes: number): string {
  const at = new Date(now + minutes * MIN);
  return `${at.getMinutes()} ${at.getHours()} * * *`;
}

function invented(now: number): FakeState {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const checks = (passed: number, running: number, failed: number): FakeCheck[] =>
    ['Types', 'Lint', 'Unit tests', 'Import tests', 'Export tests', 'Browser tests', 'Bundle size', 'Licences', 'Docs', 'Build on macOS', 'Build on Linux', 'Build on Windows'].map((name, i) => ({
      name, required: true, startedAt: ago(6 * MIN), state: i < passed ? 'SUCCESS' : i < passed + running ? 'IN_PROGRESS' : i < passed + running + failed ? 'FAILURE' : 'SUCCESS',
    }));
  const one = (number: number, title: string, ref: string, age: number, over: Partial<FakePull> = {}) => pull({ number, title, ref, createdAt: ago(age + 10 * MIN), updatedAt: ago(age), checks: checks(12, 0, 0), files: [{ path: 'src/parse-rows.ts', additions: 41, deletions: 12 }, { path: 'src/table.tsx', additions: 9, deletions: 2 }], ...over });
  const merged = (age: number): Partial<FakePull> => ({ state: 'MERGED', mergedAt: ago(age), mergedBy: 'mika' });
  return github({
    [REPOSITORY]: repository([
      one(214, 'Keep rows with an empty date', 'feature/import', 5 * MIN, { checks: checks(9, 3, 0), standing: 'BLOCKED', body: 'A file can have a row without a date.\n\n- **Before**, the row was dropped without a word.\n- **Now**, the row stays and reads “No date”.\n\nThe export writes the same rows back with an empty cell, so a file goes in and comes out alike.' }),
      one(212, 'Name the export file after its day', 'feature/export-name', 22 * MIN, { checks: checks(10, 0, 2), standing: 'BLOCKED', body: 'The export is named after the day it covers.' }),
      one(221, 'Ship the import fix', 'release/import-fix', 15 * MIN, { checks: checks(10, 0, 2), standing: 'BLOCKED', body: 'The import fix, for 2.4.' }),
      one(217, 'Name the export file', 'feature/name-export', 25 * MIN, { body: 'The export says which day it covers.' }),
      one(209, 'Log every row the import skips', 'import-log', 52 * MIN, merged(50 * MIN)),
      one(207, 'Read dates with one parser', 'one-parser', 53 * MIN, merged(51 * MIN)),
      one(205, 'Split the import into stages', 'import-stages', 54 * MIN, merged(52 * MIN)),
      one(203, 'Add sample files with no dates', 'samples', 3 * HOUR, merged(2 * HOUR)),
      one(190, 'Try another date parser', 'date-parser', 40 * MIN, { draft: true, standing: 'DRAFT' }),
    ]),
  }, { at: ago(0), rate: { limit: 5000, remaining: 4900, resetAt: ago(-HOUR) } });
}

// A picture of a table, so the file that is handed over is one that opens.
function picture(): Buffer {
  const [width, height] = [360, 200];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const line = y % 40 < 1 || x % 120 < 1;
    const empty = x > 120 && x < 240 && y > 80 && y < 120;
    const at = y * (width * 3 + 1) + 1 + x * 3;
    raw.set(line ? [200, 196, 188] : empty ? [244, 226, 200] : [253, 252, 249], at);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const task = (id: string, title: string, body: string, asker: string, at: string): Frame => ({
  id, title, body, class: 'blocking', state: 'open', acts: 0, agentSeq: Number(id.slice(1)), seenSeq: Number(id.slice(1)), born: Number(id.slice(1)), revision: 1, createdAt: at, updatedAt: at, due: null, tags: [], project: null, comments: [], outcomes: [], closed: null,
  askers: [{ agent: null, alias: null, session: asker, thread: null }],
});

const STEPS: [subject: string, activeForm: string][] = [
  ['Find where rows are lost', 'Finding where rows are lost'], ['Write a test that shows it', 'Writing a test that shows it'], ['Read what the export does', 'Reading what the export does'], ['Keep rows with an empty date', 'Keeping rows with an empty date'],
  ['Show “No date” in the table', 'Showing “No date” in the table'], ['Export the same rows', 'Exporting the same rows'], ['Time the import', 'Timing the import'], ['Open the pull request', 'Opening the pull request'], ['Tell planner', 'Telling planner'],
];

export interface CardsScene {
  env: Record<string, string>;
  prepare(paths: { shellHome: string; claudeConfigDir: string }): void;
  open(page: Page): Promise<void>;
  app(title: string): string; // a session's app id, once open
  offline(on: boolean): void; // GitHub answers nothing
  vanish(): void; // the folder of the session GONE is removed
  stop(): void;
}

export function cardsScene(): CardsScene {
  // Under the person's home and not in a temporary folder, whose documents a session keeps for itself (panel/summary/results.ts)
  const root = realpathSync(mkdtempSync(join(homedir(), '.maws-cards-')));
  const [home, hub, bin, sminos, board] = ['home', 'hub', 'bin', 'sminos', 'board'].map((name) => join(root, name)) as [string, string, string, string, string];
  for (const directory of [home, hub, bin, join(sminos, 'tasks'), board]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(hub, 'state.json'), JSON.stringify(invented(Date.now())));
  const gh = join(bin, 'gh');
  writeFileSync(gh, `#!/bin/sh\nexec '${process.execPath}' --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON '${join(REPO_ROOT, 'e2e/support/fake-gh.mts')}' '${hub}' "$@"\n`);
  chmodSync(gh, 0o755);
  // `sminos list` answers from a file, everything else from the stand-in board
  const launcher = installedStandIn(join(board, 'installed'), 12);
  const standIn = join(board, 'installed', 'bin', 'sminos-board');
  writeFileSync(standIn, readFileSync(launcher));
  chmodSync(standIn, 0o755);
  writeFileSync(launcher, `#!/bin/sh\nif [ "$1" = list ]; then exec /bin/cat '${join(board, 'rows.json')}'; fi\nexec '${standIn}' "$@"\n`);
  mkdirSync(join(board, 'installed', '.claude-plugin'), { recursive: true });
  writeFileSync(join(board, 'installed', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.99.0' }));
  const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=MAWS e2e', '-c', 'user.email=e2e@example.test', ...args], { env: isolatedGitEnv(), cwd, stdio: 'ignore' });
  let profile: AttentionProfile | undefined;
  let config = '';
  const apps = new Map<string, string>();
  const engineOf = (title: string) => profile!.ids.get(title)!;
  const acme = join(home, 'code', 'acme');

  return {
    env: {
      HOME: home, PATH, MAWS_GH: gh, MAWS_MACHINE_NAME: 'workbench', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_OPEN_LOG: join(root, 'open.log'),
      MAWS_TASK_BOARD: '1', MAWS_SMINOS_CLI: launcher, SMINOS_HOME: sminos, FAKE_SMINOS_TARGETS: join(board, 'targets.json'),
    },
    prepare: ({ shellHome, claudeConfigDir }) => {
      config = claudeConfigDir;
      for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
      profile = seedAttentionProfile({ home, config: claudeConfigDir, sessions: SESSIONS });
      for (const [path, content] of Object.entries({ 'README.md': '# Acme\n', 'src/parse-rows.ts': 'export const parseRows = (text: string) => text.split("\\n").filter((row) => row.date !== "");\n', 'src/table.tsx': 'export const Table = () => null;\n', 'package.json': '{ "name": "acme", "version": "2.4.0" }\n' })) {
        mkdirSync(dirname(join(acme, path)), { recursive: true });
        writeFileSync(join(acme, path), content);
      }
      git(acme, 'init', '-q', '-b', 'main');
      git(acme, 'add', '.');
      git(acme, 'commit', '-q', '-m', 'Start');
      git(acme, 'remote', 'add', 'origin', `https://github.com/${REPOSITORY}.git`);
      git(acme, 'config', `url.${join(root, 'nowhere')}/.insteadOf`, 'https://github.com/');
      git(acme, 'checkout', '-q', '-b', 'feature/import');
      writeFileSync(join(acme, 'src/parse-rows.ts'), 'const NO_DATE = "No date";\n\nexport const parseRows = (text: string) =>\n  text.split("\\n").map((row) => ({ ...row, date: row.date || NO_DATE }));\n');
      mkdirSync(join(acme, 'docs'));
      for (const [name, content] of Object.entries({ 'import-notes.md': '# Notes on the import\n', 'rows-lost.csv': 'file,rows\nmonday.csv,31\ntuesday.csv,12\n', 'export-findings.md': '# What the export does with an empty date\n\nIt writes an empty cell, which the import then dropped.\n', 'release-2.4.md': '# Acme 2.4\n', 'release-steps.md': '# Release steps\n' })) writeFileSync(join(acme, 'docs', name), content);
      writeFileSync(join(acme, 'docs/no-date-rows.png'), picture());
      const settings = join(claudeConfigDir, '.claude.json');
      const kept = existsSync(settings) ? (JSON.parse(readFileSync(settings, 'utf8')) as { projects?: Frame }) : {};
      writeFileSync(settings, JSON.stringify({ ...kept, projects: { ...kept.projects, [acme]: { hasTrustDialogAccepted: true } } }));
      const steps = join(claudeConfigDir, 'tasks', engineOf(WORKING));
      mkdirSync(steps, { recursive: true });
      STEPS.forEach(([subject, activeForm], i) => writeFileSync(join(steps, `${i + 1}.json`), JSON.stringify({ id: String(i + 1), subject, description: subject, activeForm, status: i < 3 ? 'completed' : i === 3 ? 'in_progress' : 'pending', blocks: [], blockedBy: [] })));
      const at = new Date(Date.now() - 13 * MIN).toISOString();
      writeFileSync(join(sminos, 'tasks', 'state.json'), JSON.stringify({ v: 1, version: 1, nextId: 43, seq: 42, successors: {}, applied: {}, tasks: {
        t41: task('t41', 'Renew the signing certificate', 'It expired on 20 December. Done when the release build signs.', engineOf(FINISHED), at),
        t42: task('t42', 'Approve the release in the store', 'Open the store and press Approve on 2.4. Done when it reads “Approved”.', engineOf(NEEDS), at),
      } }));
      writeFileSync(join(board, 'targets.json'), JSON.stringify(Object.fromEntries([FINISHED, NEEDS].map((title) => [engineOf(title), { state: 'running', project_name: 'acme' }]))));
      writeFileSync(join(board, 'rows.json'), JSON.stringify([{
        project: 'acme', alias: HELPER, session: engineOf(HELPER), kind: 'seat', machine: 'workbench', local: true, state: 'busy', charge: '212 of 412 tests', former: [], thread: null, opened: 'spawned',
        origin: { kind: 'sminos-spawn', spawnerSession: engineOf(WORKING) }, seat: { created: at, options: {} }, first_joined: at, by_machine: null, cwd: acme,
      }]));
    },
    open: async (page) => {
      const listed = async () => value(await invoke(page, 'session.list', {})).sessions;
      await expect.poll(async () => (await listed()).length, { timeout: 60_000 }).toBe(SESSIONS.length);
      await addProjects(page, profile!);
      for (const { title } of SESSIONS) apps.set(title, (await listed()).find(({ engineSessionId }) => engineSessionId === engineOf(title))!.appId);
      for (const [title, tell] of [[FINISHED, finished], [QUIET, quiet], [NEEDS, needs], [WORKING, working]] as const) {
        const appSessionId = apps.get(title)! as never;
        const outputs = join(config, 'jobs', engineOf(title));
        mkdirSync(outputs, { recursive: true });
        const output = (id: string) => join(outputs, `${id}.output`);
        for (const [id, text] of Object.entries(OUTPUT)) writeFileSync(output(id), text);
        const { story, prompts } = tell(engineOf(title), { cwd: acme, output });
        value(await invoke(page, 'session.rename', { appSessionId, title })); // a replay binds an engine id of its own, and leaves the transcript's title behind
        await launchReady(page, appSessionId, story.save(join(root, `${randomUUID()}.jsonl`)), { cwd: acme, gateway: 'direct' });
        const ended = async () => value(await invoke(page, 'session.events', { appSessionId, afterSeq: null, limit: null })).events.filter(({ kind }) => kind === 'turn.ended').length;
        for (const [i, content] of prompts.entries()) {
          const before = await ended();
          value(await invoke(page, 'session.send', { appSessionId, content }));
          if (i < prompts.length - 1 || title === FINISHED || title === QUIET) await expect.poll(ended, { message: `${title}: turn ${i + 1} is over`, timeout: 60_000 }).toBeGreaterThan(before);
          else await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId })).turn, { message: `${title}: its last turn runs`, timeout: 60_000 }).not.toBeNull();
        }
      }
      await clearToasts(page);
    },
    app: (title) => apps.get(title)!,
    offline: (on) => {
      const state = JSON.parse(readFileSync(join(hub, 'state.json'), 'utf8')) as FakeState;
      writeFileSync(join(hub, 'state.json'), JSON.stringify({ ...state, mode: on ? 'offline' : 'fine' }));
    },
    vanish: () => profile!.vanish(profile!.scratch[0]!),
    stop: () => {
      profile?.stop();
      if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    },
  };
}

const OUTPUT: Record<string, string> = {
  bimport01: ' RERUN  src/parse-rows.ts\n\n ✓ parse-rows (31)\n ✓ table (12)\n ✗ export › closes on stop\n\n Tests  1 failed | 42 passed\n Waiting for file changes...\n',
  bexport01: 'Exporting 31 files\n 12 of 31 written\n',
  blint0001: 'No problems\n',
  bsample01: '31 sample files written\n',
  bsize0001: 'bundle  812 kB\nerror: 812 kB, over the 800 kB limit\n',
};
