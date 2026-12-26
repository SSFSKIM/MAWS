// The launch decision (the P2-C document, Design §2 and §3; acceptance G1 and G2 for MAWS's side): per MAWS-owned launch,
// the desired state from the lane and the resolved style, the recorded state from the transcript, and the flags that
// bring the snapshot to the desired state; the advertisement while the lane carries the plugin's message tool; the record
// written at `launching`; and the mismatch check at the launch's first `session.init`. P4-R7z (the P4 spec's Decision
// Log 92): only a style declaring the to-human plugin's message tool carries the lane, with supplement 3 beside it.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { LaunchSpecSchema, type LaunchSpec } from '@shared/engine/launch-spec';
import {
  CONTRACT_HEADER, LEGACY_CONTRACT_1, LEGACY_CONTRACT_5, LEGACY_CONTRACT_7, LEGACY_MESSAGE_TOOL_ALIAS, LEGACY_SUPPLEMENT_1, LEGACY_SUPPLEMENT_2, NATIVE_TO_HUMAN_ENV, SUBAGENT_MESSAGES_ENV, SUPPLEMENT_HEADER,
  TO_HUMAN_MIRROR_VERSION, TO_HUMAN_SUPPLEMENT, TO_HUMAN_SUPPLEMENT_ENGINE, TO_HUMAN_SUPPLEMENT_SHEET, TO_HUMAN_SUPPLEMENT_VERSION,
} from '@shared/owner/contract';
import { ENGINE_QUESTION_SHEET_CAPABILITY } from '@shared/host/socket-protocol'; // the question sheet's C5
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set'; // board ticket 421
import { advertisementOf, drawnBy } from '@shared/owner/draws';
import { FOLD_SUMMARIES_ENV } from '@shared/owner/folds';
import { slugOf } from '../../engine-host/fs/paths';
import { installToHumanPlugin, PLUGIN_STYLE } from '../../../test/support/to-human-plugin';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import type { HostDispatch } from '@shared/host/host-supervisor';
import { decideFlags, desiredSource, laneOn, OwnerChannelLaunches, ownerChannelLaunch, ownerChannelLaunched, type OwnerChannelLaunchDeps, type OwnerLaunchSetup } from './launch';
import type { RecordedState } from './prompt-state';

const SUPP = `supplement:${TO_HUMAN_SUPPLEMENT_VERSION}` as const; // P4-R7z: supplement 3
const ADVERTISED = String(TO_HUMAN_MIRROR_VERSION); // U2b: the number MAWS advertises where it draws the view

it('MAWS appends supplement 3 and advertises 8, MAWS offering no message tool (P4-R7z)', () => {
  expect([SUPP, ADVERTISED]).toEqual(['supplement:3', '8']);
});

describe('decideFlags: the decision table (Design §2; P2-C2 adds the supplement), with the flag declared', () => {
  const cell = (desired: Parameters<typeof decideFlags>[0], recorded: RecordedState) => {
    const { append, off, applied } = decideFlags(desired, recorded, true);
    return { append, off, applied };
  };
  const SUPPLEMENTED = { append: 'supplement', off: true, applied: 'external-style-plus-supplement' } as const;
  const OFF = { append: null, off: true, applied: 'off' } as const;
  it.each([
    ['external-style-plus-supplement', 'unrecorded', { append: 'supplement', off: false, applied: 'external-style-plus-supplement' }],
    ['external-style-plus-supplement', SUPP, { append: 'supplement', off: false, applied: 'external-style-plus-supplement' }],
    // P4-R7z: everything MAWS appended before supplement 3 gives way to it at once
    ['external-style-plus-supplement', 'supplement:2', SUPPLEMENTED],
    ['external-style-plus-supplement', 'supplement:1', SUPPLEMENTED],
    ['external-style-plus-supplement', 'contract:7', SUPPLEMENTED],
    ['external-style-plus-supplement', 'contract:5', SUPPLEMENTED],
    ['external-style-plus-supplement', 'contract:1', SUPPLEMENTED],
    ['external-style-plus-supplement', 'alias', SUPPLEMENTED],
    ['external-style-plus-supplement', 'supplement:4', SUPPLEMENTED], // a version MAWS never appended
    ['external-style-plus-supplement', 'none', SUPPLEMENTED],
    ['off', 'unrecorded', { append: null, off: false, applied: 'off' }],
    ['off', 'none', { append: null, off: false, applied: 'off' }],
    ['off', 'contract:7', OFF],
    ['off', 'contract:1', OFF],
    ['off', 'supplement:2', OFF],
    ['off', SUPP, OFF],
    ['off', 'alias', OFF],
  ] as const)('desired %s, recorded %s', (desired, recorded, expected) => {
    expect(cell(desired, recorded)).toEqual(expected);
  });
});

// Board ticket 421 (D12): a session whose question tool is the engine's appends supplement 4 in place of 3 and records it;
// its question tool never changes, so what its prompt recorded is what the decision wants, and the table has no new row
describe('decideFlags for the engine’s question tool (board ticket 421, D12)', () => {
  it.each([
    ['unrecorded', { append: 'supplement-engine', off: false, applied: 'external-style-plus-supplement' }],
    ['supplement:4', { append: 'supplement-engine', off: false, applied: 'external-style-plus-supplement' }],
    ['supplement:3', { append: 'supplement-engine', off: true, applied: 'external-style-plus-supplement' }],
    ['none', { append: 'supplement-engine', off: true, applied: 'external-style-plus-supplement' }],
  ] as const)('desired the supplement, recorded %s', (recorded, expected) => {
    const { append, off, applied } = decideFlags('external-style-plus-supplement', recorded, true, 'engine');
    expect({ append, off, applied }).toEqual(expected);
  });
  it('the lane off appends nothing whatever the question tool', () => {
    expect(decideFlags('off', 'supplement:4', true, 'engine')).toEqual({ append: null, off: true, offUnavailable: false, applied: 'off' });
  });
});

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F6, §R): a sheet launch appends
// supplement 5 and records it; a prompt recorded under 4 (the same session, launched before its host made it a sheet
// launch) or under 3 renders anew
describe('decideFlags for a sheet launch (the question sheet’s C5, F6)', () => {
  it.each([
    ['unrecorded', { append: 'supplement-sheet', off: false, applied: 'external-style-plus-supplement' }],
    ['supplement:5', { append: 'supplement-sheet', off: false, applied: 'external-style-plus-supplement' }],
    ['supplement:4', { append: 'supplement-sheet', off: true, applied: 'external-style-plus-supplement' }],
    ['supplement:3', { append: 'supplement-sheet', off: true, applied: 'external-style-plus-supplement' }],
    ['none', { append: 'supplement-sheet', off: true, applied: 'external-style-plus-supplement' }],
  ] as const)('desired the supplement, recorded %s', (recorded, expected) => {
    const { append, off, applied } = decideFlags('external-style-plus-supplement', recorded, true, 'sheet');
    expect({ append, off, applied }).toEqual(expected);
  });
});

describe('decideFlags without the flag: applied stays what the snapshot keeps, until the next compaction', () => {
  const appends = { 'external-style-plus-supplement': 'supplement' } as Record<string, string>;
  it.each([
    ['external-style-plus-supplement', 'contract:7', 'maws-contract'], // MAWS's former contract stays in force
    ['external-style-plus-supplement', 'supplement:2', 'external-style-plus-supplement'],
    ['external-style-plus-supplement', 'none', 'external-compatible-style'], // the style in effect, its supplement missing
    ['external-style-plus-supplement', 'alias', 'external-compatible-style'], // the alias alone carries none of MAWS's texts
    ['off', 'contract:7', 'maws-contract'],
    ['off', 'supplement:2', 'external-style-plus-supplement'],
    ['off', 'alias', 'off'],
  ] as const)('desired %s, recorded %s: no "off", applied %s', (desired, recorded, applied) => {
    expect(decideFlags(desired, recorded, false)).toEqual({ append: appends[desired] ?? null, off: false, offUnavailable: true, applied });
  });
  it('an unwanted "off" is never unavailable', () => {
    expect(decideFlags('external-style-plus-supplement', SUPP, false)).toEqual({ append: 'supplement', off: false, offUnavailable: false, applied: 'external-style-plus-supplement' });
    expect(decideFlags('off', 'none', false)).toEqual({ append: null, off: false, offUnavailable: false, applied: 'off' });
  });
});

describe('desiredSource: the lane carried only where the plugin registers its message tool (P4-R7z)', () => {
  it('the supplement with the lane on and the tool, off otherwise', () => {
    expect(desiredSource(true, { messageTool: true })).toBe('external-style-plus-supplement');
    expect(desiredSource(true, { messageTool: false })).toBe('off');
    expect(desiredSource(false, { messageTool: true })).toBe('off');
    expect(desiredSource(false, { messageTool: false })).toBe('off');
  });
});

describe('the lane', () => {
  it('is the override when set, else the app’s switch', () => {
    expect(laneOn(true, 'inherit')).toBe(true);
    expect(laneOn(false, 'inherit')).toBe(false);
    expect(laneOn(false, 'on')).toBe(true);
    expect(laneOn(true, 'off')).toBe(false);
  });
});

describe('ownerChannelLaunch over a scratch config home', () => {
  let root: string;
  let configHome: string;
  let work: string;
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let appEnabled: boolean;
  let declares: boolean | undefined;
  let binaryCalls: number;
  let launches: OwnerChannelLaunches;
  let s: OwnerLaunchSetup;
  let record: AppSessionId;
  const ENGINE_ID = '11111111-1111-4111-8111-111111111111' as SessionId;
  const AT = '2026-10-09T10:00:00.000Z';

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-owner-launch-')));
    configHome = join(root, 'engine-config');
    work = join(root, 'work');
    mkdirSync(configHome, { recursive: true });
    mkdirSync(work, { recursive: true });
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    record = index.sessions.upsertFromSummary(summary({ sessionId: ENGINE_ID, directory: work })).record.appId;
    appEnabled = true;
    declares = true;
    binaryCalls = 0;
    const dispatch: HostDispatch = async (_owner, name) => {
      if (name !== 'engine.binaryInfo') throw new Error(`unexpected ${name}`);
      binaryCalls += 1;
      return { ok: true, value: { path: '/bin/claude', testedVersion: '2.1.293', version: '2.1.295', ok: true, error: null, ...(declares === undefined ? {} : { declaresSystemPromptSnapshot: declares }) } };
    };
    launches = new OwnerChannelLaunches({ store: index.ownerChannel, appEnabled: () => appEnabled, systemRoot: join(root, 'system'), log: () => {} });
    s = { env: { HOME: join(root, 'home'), CLAUDE_CONFIG_DIR: configHome }, dispatch, sessions: index.sessions, log: () => {}, owner: launches };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    index.close();
    dir.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  const spec = (over: Partial<LaunchSpec> = {}): LaunchSpec =>
    LaunchSpecSchema.parse({
      appSessionId: record, cwd: work, additionalDirectories: [], model: null, effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
      resume: null, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, replay: null, inheritGrantsFrom: null, ...over,
    });
  const resumeSpec = (over: Partial<LaunchSpec> = {}) => spec({ resume: { sessionId: ENGINE_ID, fork: false }, ...over });
  const put = (path: string, content: string | object) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  };
  // The transcript the resume reads, under the config home of the given environment
  const snapshotLine = (lastSegment: string | null) =>
    `${JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['You are an agent.', ...(lastSegment === null ? [] : [lastSegment])] } })}\n`;
  const transcriptPath = (home: string) => join(home, 'projects', slugOf(work), `${ENGINE_ID}.jsonl`);
  const transcript = (home: string, lastSegment: string | null) => put(transcriptPath(home), snapshotLine(lastSegment));
  // a later launch rendering anew records another snapshot (the engine only ever appends)
  const recordSnapshot = (home: string, lastSegment: string | null) => appendFileSync(transcriptPath(home), snapshotLine(lastSegment));
  // The to-human plugin's style selected, declaring `declared` (6: its message tool), the plugin enabled beside it
  const style = (home: string, declared = 6) => installToHumanPlugin(home, { declared });
  // A user style of any other name, declaring `declared`
  const localStyle = (home: string, name: string, declared: number) => {
    put(join(home, `output-styles/${name}.md`), `---\nname: ${name}\nmaws-to-human-contract: ${declared}\n---\nbody\n`);
    put(join(home, 'settings.json'), { outputStyle: name });
  };
  const init = (outputStyle: string | null, seq: number | null = 1) =>
    ({ id: `e${seq}`, sessionId: ENGINE_ID, at: AT, seq, agentId: null, parentToolUseId: null, kind: 'session.init', outputStyle }) as unknown as SessionEvent;

  it('a new session under the plugin’s style appends supplement 3, advertises 8, and records unrecorded → the supplemented source', async () => {
    style(configHome);
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec({ extraSettings: { env: { CUA_BROWSER_BACKENDS: '/sock' } } }), { kind: 'new', transcriptOf: null });
    expect(decided.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
    expect(decided.appendSystemPrompt).not.toContain(CONTRACT_HEADER(0).slice(0, -3)); // no contract of MAWS's, of any version
    expect(decided.systemPromptSnapshot ?? null).toBeNull();
    expect(decided.extraSettings).toEqual({ env: { CUA_BROWSER_BACKENDS: '/sock', [NATIVE_TO_HUMAN_ENV]: ADVERTISED, [SUBAGENT_MESSAGES_ENV]: '1' } }); // no SessionStart hook any more
    expect(decision).toMatchObject({ appSessionId: record, laneOn: true, desired: 'external-style-plus-supplement', recorded: 'unrecorded', appended: true, snapshotOff: false, applied: 'external-style-plus-supplement', style: PLUGIN_STYLE });
    expect(binaryCalls).toBe(0); // "off" was never wanted
    launches.launched(decision!, { launchId: 'l1', at: AT });
    expect(index.ownerChannel.session(record)).toMatchObject({ launchId: 'l1', launchedAt: AT, enabledAt: AT, desired: 'external-style-plus-supplement', recorded: 'unrecorded', appended: true, snapshotOff: false, applied: 'external-style-plus-supplement', style: PLUGIN_STYLE });
  });

  // No to-human plugin's tool, no to-human lane: the switch stays on (its watermark set), the launch wants nothing
  it.each([
    ['no style (the default)', () => {}, {}],
    ['the plugin’s style declaring 2, marks', () => style(configHome, 2), {}],
    ['the plugin’s style declaring 4, before its tool', () => style(configHome, 4), {}],
    ['the plugin’s style declaring 5', () => style(configHome, 5), {}],
    ['the plugin’s style with the to-human plugin off', () => installToHumanPlugin(configHome, { toHuman: false }), {}],
    ['the plugin’s style with the launch profile’s plugin off', () => style(configHome), { enabledPlugins: { 'to-human@doperpowers': false } }],
    ['the plugin’s style under the launch profile’s hooks none', () => style(configHome), { disableAllHooks: true }],
    ['a user style of another name declaring 6', () => localStyle(configHome, 'report', 6), {}],
  ] as const)('a new session under %s runs with the lane off: nothing appended, no variable', async (_, select, profile) => {
    select();
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec({ extraSettings: { ...profile, env: { CUA_BROWSER_BACKENDS: '/sock' } } }), { kind: 'new', transcriptOf: null });
    expect(decided.appendSystemPrompt ?? null).toBeNull();
    expect(decided.extraSettings).toEqual({ ...profile, env: { CUA_BROWSER_BACKENDS: '/sock' } });
    expect(decision).toMatchObject({ laneOn: true, desired: 'off', recorded: 'unrecorded', appended: false, snapshotOff: false, applied: 'off' });
    launches.launched(decision!, { launchId: 'l1', at: AT });
    expect(index.ownerChannel.session(record)).toMatchObject({ enabledAt: AT, desired: 'off', applied: 'off' });
  });

  // P4-R7z: a session MAWS gave an earlier contract, supplement or P4-R7y's alias renders anew at its next launch, once
  it.each([
    ['contract 7', LEGACY_CONTRACT_7.text, 'contract:7'],
    ['contract 5', LEGACY_CONTRACT_5.text, 'contract:5'],
    ['contract 1', LEGACY_CONTRACT_1.text, 'contract:1'],
    ['supplement 2', LEGACY_SUPPLEMENT_2.text, 'supplement:2'],
    ['supplement 1', LEGACY_SUPPLEMENT_1.text, 'supplement:1'],
    ['P4-R7y’s alias', LEGACY_MESSAGE_TOOL_ALIAS, 'alias'],
  ] as const)('a session recorded under %s, now under the plugin’s style: supplement 3 appended and "off" passed, once', async (_, text, recorded) => {
    transcript(configHome, text);
    style(configHome);
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(decided).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT, systemPromptSnapshot: 'off', extraSettings: { env: { [NATIVE_TO_HUMAN_ENV]: '8' } } });
    expect(decision).toMatchObject({ desired: 'external-style-plus-supplement', recorded, snapshotOff: true, applied: 'external-style-plus-supplement' });
    recordSnapshot(configHome, TO_HUMAN_SUPPLEMENT);
    expect((await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record })).record).toMatchObject({ recorded: SUPP, snapshotOff: false });
    expect(binaryCalls).toBe(1); // asked once, for the launch that wanted "off"
  });

  it('a session recorded under contract 7 with no plugin style: "off" passed, nothing appended, the lane off', async () => {
    transcript(configHome, LEGACY_CONTRACT_7.text);
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(decided).toMatchObject({ systemPromptSnapshot: 'off', extraSettings: null });
    expect(decided.appendSystemPrompt ?? null).toBeNull();
    expect(decision).toMatchObject({ laneOn: true, desired: 'off', recorded: 'contract:7', appended: false, snapshotOff: true, applied: 'off' });
  });

  it('a style moving back from 6 to 4 drops the recorded supplement with the lane; a key bump keeping the shape changes nothing', async () => {
    transcript(configHome, `${SUPPLEMENT_HEADER(TO_HUMAN_SUPPLEMENT_VERSION)}\n\nthe supplement`);
    style(configHome, 4);
    const four = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(four.spec.appendSystemPrompt ?? null).toBeNull();
    expect(four.record).toMatchObject({ desired: 'off', recorded: SUPP, snapshotOff: true, applied: 'off' });
    style(configHome, 9);
    const later = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(later.spec.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
    expect(later.record).toMatchObject({ desired: 'external-style-plus-supplement', recorded: SUPP, snapshotOff: false });
  });

  it('a resume with the override off over a recorded supplement passes "off", no append and no variable', async () => {
    transcript(configHome, TO_HUMAN_SUPPLEMENT);
    style(configHome);
    index.ownerChannel.setOverride(record, 'off');
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(decided).toMatchObject({ systemPromptSnapshot: 'off', extraSettings: null });
    expect(decided.appendSystemPrompt ?? null).toBeNull();
    expect(decision).toMatchObject({ laneOn: false, override: 'off', desired: 'off', recorded: SUPP, appended: false, snapshotOff: true, applied: 'off' });
    launches.launched(decision!, { launchId: 'l2', at: AT });
    expect(index.ownerChannel.session(record)).toMatchObject({ enabledAt: null, applied: 'off', snapshotOff: true });
  });

  it('turned on again over a session that recorded none: the append, the flag and the variable', async () => {
    transcript(configHome, null);
    style(configHome);
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(decided).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT, systemPromptSnapshot: 'off', extraSettings: { env: { [NATIVE_TO_HUMAN_ENV]: ADVERTISED } } });
    expect(decision).toMatchObject({ recorded: 'none', snapshotOff: true, applied: 'external-style-plus-supplement' });
  });

  it('a binary without the flag: no "off", applied stays the snapshot’s, and the decision says the change waits', async () => {
    style(configHome);
    for (const answer of [false, undefined]) {
      declares = answer;
      transcript(configHome, null);
      const { spec: decided, record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
      expect(decided.systemPromptSnapshot ?? null).toBeNull();
      expect(decided.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
      expect(decision).toMatchObject({ snapshotOff: false, offUnavailable: true, applied: 'external-compatible-style' });
      launches.launched(decision!, { launchId: 'l1', at: AT });
      expect(index.ownerChannel.session(record)).toMatchObject({ snapshotOff: false, offUnavailable: true, applied: 'external-compatible-style' });
    }
  });

  // Board ticket 421 (Interfaces §F): the supplement follows the set the spec serves; a spec with no set is the full set's
  it('a launch whose set asks with the engine’s question tool appends supplement 4 and records it; MAWS’s ask, supplement 3', async () => {
    style(configHome);
    const engineSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' as const };
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec({ mawsTools: engineSet }), { kind: 'new', transcriptOf: null });
    expect(decided).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT_ENGINE, mawsTools: engineSet, extraSettings: { env: { [NATIVE_TO_HUMAN_ENV]: ADVERTISED } } });
    expect(decision).toMatchObject({ desired: 'external-style-plus-supplement', recorded: 'unrecorded', appended: true, snapshotOff: false, applied: 'external-style-plus-supplement' });
    // resumed over what that launch recorded: nothing to render anew
    transcript(configHome, TO_HUMAN_SUPPLEMENT_ENGINE);
    expect((await ownerChannelLaunch(s, resumeSpec({ mawsTools: engineSet }), { kind: 'resume', transcriptOf: record })).record).toMatchObject({ recorded: 'supplement:4', appended: true, snapshotOff: false });
    // MAWS's ask, the set not full otherwise: supplement 3, as with no set at all
    const mawsAsk = { ...FULL_MAWS_TOOL_SET, artifacts: false, documents: false, dashboards: false };
    expect((await ownerChannelLaunch(s, spec({ mawsTools: mawsAsk }), { kind: 'new', transcriptOf: null })).spec.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
  });

  // The question sheet's C5 (F6, §R; X18 as amended): on a host that lists engine.questionSheet, the engine's question tool
  // is a sheet launch's, supplement 5, and a prompt recorded under 4 renders anew; MAWS's ask is never asked about
  it('a launch of the engine’s question tool on a host listing engine.questionSheet appends supplement 5, and renders a prompt recorded under 4 anew', async () => {
    style(configHome);
    const asked: string[] = [];
    const sheet: OwnerLaunchSetup = { ...s, hostLists: async (capability) => (asked.push(capability), capability === ENGINE_QUESTION_SHEET_CAPABILITY) };
    const engineSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' as const };
    const { spec: decided, record: decision } = await ownerChannelLaunch(sheet, spec({ mawsTools: engineSet }), { kind: 'new', transcriptOf: null });
    expect(decided).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT_SHEET, mawsTools: engineSet });
    expect(decision).toMatchObject({ recorded: 'unrecorded', appended: true, snapshotOff: false, applied: 'external-style-plus-supplement' });
    expect(asked).toEqual([ENGINE_QUESTION_SHEET_CAPABILITY]);
    transcript(configHome, TO_HUMAN_SUPPLEMENT_ENGINE);
    const resumed = await ownerChannelLaunch(sheet, resumeSpec({ mawsTools: engineSet }), { kind: 'resume', transcriptOf: record });
    expect(resumed.spec).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT_SHEET, systemPromptSnapshot: 'off' });
    expect(resumed.record).toMatchObject({ recorded: 'supplement:4', appended: true, snapshotOff: true });
    recordSnapshot(configHome, TO_HUMAN_SUPPLEMENT_SHEET); // that launch rendered anew: the engine appends its snapshot
    expect((await ownerChannelLaunch(sheet, resumeSpec({ mawsTools: engineSet }), { kind: 'resume', transcriptOf: record })).record).toMatchObject({ recorded: 'supplement:5', snapshotOff: false });
    // MAWS's ask: supplement 3, the host not asked
    asked.length = 0;
    expect((await ownerChannelLaunch(sheet, spec(), { kind: 'new', transcriptOf: null })).spec.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
    expect(asked).toEqual([]);
    // a host without it: supplement 4, as before this child
    const older: OwnerLaunchSetup = { ...s, hostLists: async () => false };
    expect((await ownerChannelLaunch(older, spec({ mawsTools: engineSet }), { kind: 'new', transcriptOf: null })).spec.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT_ENGINE);
  });

  it('a fork reads its parent’s transcript', async () => {
    transcript(configHome, `${CONTRACT_HEADER(5)}\n\nan older contract`);
    style(configHome);
    const child = index.sessions.upsertFromSummary(summary({ directory: work })).record.appId;
    const forked = spec({ appSessionId: child, resume: { sessionId: ENGINE_ID, fork: true }, inheritGrantsFrom: record });
    const { record: decision } = await ownerChannelLaunch(s, forked, { kind: 'fork', transcriptOf: record });
    expect(decision).toMatchObject({ appSessionId: child, recorded: 'contract:5', appended: true, snapshotOff: true });
  });

  it('reads the config home of the engine’s environment (s.env), never main’s process.env', async () => {
    const mainHome = join(root, 'main-config');
    vi.stubEnv('CLAUDE_CONFIG_DIR', mainHome);
    style(mainHome); // a style only main's own environment would find
    transcript(mainHome, TO_HUMAN_SUPPLEMENT);
    transcript(configHome, null); // the engine's home: nothing recorded
    const { record: decision } = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
    expect(decision).toMatchObject({ desired: 'off', recorded: 'none', style: 'default' });
  });

  it('the app switch off, and no override: the lane is off and nothing is appended', async () => {
    style(configHome);
    appEnabled = false;
    const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null });
    expect(decided.extraSettings).toBeNull();
    expect(decided.appendSystemPrompt ?? null).toBeNull();
    expect(decision).toMatchObject({ laneOn: false, desired: 'off', applied: 'off' });
    index.ownerChannel.setOverride(record, 'on');
    expect((await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null })).record).toMatchObject({ laneOn: true, override: 'on', desired: 'external-style-plus-supplement' });
  });

  // P4-R7z: the advertisement goes exactly where the lane carries the plugin's tool; no launch carries a hook of MAWS's
  it('every launch kind advertises 8 while the lane is on under the plugin’s style, and not while it is off or under another style; none carries a hook', async () => {
    transcript(configHome, TO_HUMAN_SUPPLEMENT);
    const child = index.sessions.upsertFromSummary(summary({ directory: work })).record.appId;
    const kinds = [
      { kind: 'new' as const, spec: spec(), transcriptOf: null },
      { kind: 'fork' as const, spec: spec({ appSessionId: child, resume: { sessionId: ENGINE_ID, fork: true }, inheritGrantsFrom: record }), transcriptOf: record },
      { kind: 'resume' as const, spec: resumeSpec(), transcriptOf: record },
    ];
    for (const [on, declared] of [[true, 6], [false, 6], [true, 4]] as const) {
      appEnabled = on;
      style(configHome, declared);
      for (const { kind, spec: given, transcriptOf } of kinds) {
        const { spec: decided, record: decision } = await ownerChannelLaunch(s, given, { kind, transcriptOf });
        const carried = on && declared === 6;
        expect(decision, `${kind}, lane ${on ? 'on' : 'off'}, style ${declared}`).toMatchObject({ kind, laneOn: on, desired: carried ? 'external-style-plus-supplement' : 'off' });
        const settings = decided.extraSettings as { env?: Record<string, string>; hooks?: unknown } | null;
        expect(settings?.hooks ?? null).toBeNull();
        expect(settings?.env?.[NATIVE_TO_HUMAN_ENV] ?? null).toBe(carried ? ADVERTISED : null);
        expect(LaunchSpecSchema.parse(decided)).toEqual(decided);
      }
    }
  });

  // P4-R7z: under the launch profile's hooks `none` the plugin's hooks do not load, so its tool is not registered: a
  // session that recorded the supplement drops it, and the profile's own settings pass as they are
  it('under hooks none the lane is off: nothing appended, the profile’s settings kept, a recorded supplement dropped', async () => {
    style(configHome);
    const hooksNone = { extraSettings: { disableAllHooks: true, hooks: { Stop: [{ hooks: [] }] } } };
    const fresh = await ownerChannelLaunch(s, spec(hooksNone), { kind: 'new', transcriptOf: null });
    expect(fresh.spec.appendSystemPrompt ?? null).toBeNull();
    expect(fresh.spec.extraSettings).toEqual({ disableAllHooks: true, hooks: { Stop: [{ hooks: [] }] } });
    expect(fresh.record).toMatchObject({ laneOn: true, desired: 'off' });
    transcript(configHome, TO_HUMAN_SUPPLEMENT);
    const resumed = await ownerChannelLaunch(s, resumeSpec(hooksNone), { kind: 'resume', transcriptOf: record });
    expect(resumed.spec.systemPromptSnapshot).toBe('off');
    expect(resumed.record).toMatchObject({ desired: 'off', recorded: SUPP, snapshotOff: true, applied: 'off' });
  });

  it('without the owner channel (no index), the spec goes unchanged and nothing is recorded', async () => {
    const plain = spec();
    expect(await ownerChannelLaunch({ ...s, owner: null }, plain, { kind: 'new', transcriptOf: null })).toEqual({ spec: plain, record: null });
  });

  // The UX wave, U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, Interfaces §A, §G and §M; M4):
  // the number follows who will draw, read from each applicable installation's declaration; it is reserved in the index
  // as the decision's last act and bound when the host answers; the summaries' switch rides in the same settings env.
  describe('who draws: the advertisement, its reservation, and the summaries’ value', () => {
    const launchesWith = (over: Partial<OwnerChannelLaunchDeps>) => {
      launches = new OwnerChannelLaunches({ store: index.ownerChannel, appEnabled: () => appEnabled, systemRoot: join(root, 'system'), log: () => {}, now: () => AT, ...over });
      s = { ...s, owner: launches };
    };
    const envOf = (decided: LaunchSpec) => ((decided.extraSettings as { env?: Record<string, string> } | null)?.env ?? {}) as Record<string, string>;
    const decide = async () => ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null });
    // a second installation of the to-human plugin that applies here: project scope for the launch's folder
    const secondInstallation = (declares: boolean) => {
      const path = join(configHome, 'plugins', 'cache', 'other', 'to-human', '0.9.0');
      mkdirSync(path, { recursive: true });
      if (declares) writeFileSync(join(path, 'maws-surface.json'), JSON.stringify({ toHumanView: { drawsFrom: 9 } }));
      const file = join(configHome, 'plugins', 'installed_plugins.json');
      const registry = JSON.parse(readFileSync(file, 'utf8')) as { plugins: Record<string, unknown[]> };
      registry.plugins['to-human@other'] = [{ scope: 'project', projectPath: work, installPath: path, version: '0', installedAt: AT, lastUpdated: AT }];
      writeFileSync(file, JSON.stringify(registry));
      const settings = JSON.parse(readFileSync(join(configHome, 'settings.json'), 'utf8')) as { enabledPlugins: Record<string, boolean> };
      settings.enabledPlugins['to-human@other'] = true;
      writeFileSync(join(configHome, 'settings.json'), JSON.stringify(settings));
    };

    // §G, the first table, with the cutover's switch injected on
    describe('§G with the mod route on', () => {
      beforeEach(() => launchesWith({ modRoute: true }));
      it.each([
        ['the lane off, no applicable installation', (): void => { appEnabled = false; }, null, false],
        ['the lane off, an applicable installation whose hooks load (older)', (): void => { appEnabled = false; style(configHome); }, null, true],
        ['the lane off, an applicable installation whose hooks load (newer)', (): void => { appEnabled = false; installToHumanPlugin(configHome, { declares: true }); }, null, true],
        ['a style that carries no tool, an installation whose hooks load', (): void => { style(configHome, 4); }, null, true],
        ['the lane on, an older installation', (): void => { style(configHome); }, 8, true],
        ['the lane on, an installation with a higher version and no declaration', (): void => { installToHumanPlugin(configHome, { version: '9.9.9' }); }, 8, true],
        ['the lane on, a newer installation', (): void => { installToHumanPlugin(configHome, { declares: true }); }, 9, true],
        ['the lane on, two installations of which one lacks the declaration', (): void => { installToHumanPlugin(configHome, { declares: true }); secondInstallation(false); }, 8, true],
        ['the lane on, two declaring installations', (): void => { installToHumanPlugin(configHome, { declares: true }); secondInstallation(true); }, 9, true],
      ] as const)('%s: advertises %s; the reservation finds the plugin: %s', async (_, given, number, plugin) => {
        given();
        const { spec: decided, record: decision } = await decide();
        expect(envOf(decided)[NATIVE_TO_HUMAN_ENV] ?? null).toBe(number === null ? null : String(number));
        expect(decision).toMatchObject({ advertised: number, plugin, reserved: true });
        expect(index.ownerChannel.session(record)?.advertised).toEqual({ launchId: null, number, plugin, at: AT });
      });

      it('under hooks none no installation’s hooks load: no advertisement, and the reservation finds no plugin', async () => {
        installToHumanPlugin(configHome, { declares: true });
        const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec({ extraSettings: { disableAllHooks: true } }), { kind: 'new', transcriptOf: null });
        expect(envOf(decided)[NATIVE_TO_HUMAN_ENV]).toBeUndefined();
        expect(decision).toMatchObject({ advertised: null, plugin: false });
      });

      it('reads the declaration of each applicable installation at the launch', async () => {
        const read: string[] = [];
        launchesWith({ modRoute: true, readDeclaration: async (path) => (read.push(path), true) });
        const first = installToHumanPlugin(configHome);
        secondInstallation(false);
        expect((await decide()).record).toMatchObject({ advertised: 9 });
        expect(read.sort()).toEqual([first, join(configHome, 'plugins', 'cache', 'other', 'to-human', '0.9.0')].sort());
      });
    });

    // Board ticket 850 (the owner, 2026-11-23): MAWS's mirror draws the view in every session again; contract.ts's switch,
    // read with nothing injected, is off, so a lane-on launch beside a declaring installation of 0.9.0 advertises 8.
    it('with nothing injected, a lane-on launch beside a declaring 0.9.0 installation advertises 8 and reserves 8 (ticket 850)', async () => {
      launchesWith({});
      installToHumanPlugin(configHome, { declares: true, version: '0.9.0' });
      const { spec: decided, record: decision } = await decide();
      expect(envOf(decided)[NATIVE_TO_HUMAN_ENV]).toBe('8');
      expect(decision).toMatchObject({ advertised: 8, plugin: true, reserved: true });
      expect(index.ownerChannel.session(record)?.advertised).toEqual({ launchId: null, number: 8, plugin: true, at: AT });
    });

    it('with the switch of contract.ts off, a newer installation still advertises 8: no launch carries 9 before the cutover', async () => {
      launchesWith({ modRoute: false }); // the cutover's switch off
      installToHumanPlugin(configHome, { declares: true });
      const { spec: decided, record: decision } = await decide();
      expect(envOf(decided)[NATIVE_TO_HUMAN_ENV]).toBe('8');
      expect(decision).toMatchObject({ advertised: 8, plugin: true });
    });

    it('writes the reservation before the send and binds it when the host answers', async () => {
      launchesWith({ modRoute: true });
      installToHumanPlugin(configHome, { declares: true });
      const { record: decision } = await decide();
      expect(index.ownerChannel.session(record)).toMatchObject({ launchId: null, advertised: { launchId: null, number: 9, plugin: true } });
      ownerChannelLaunched(s, decision, { launchId: 'l1', at: AT });
      expect(index.ownerChannel.session(record)).toMatchObject({ launchId: 'l1', advertised: { launchId: 'l1', number: 9, plugin: true } });
    });

    // Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D7): a prestart's decision, made with nothing written
    it('reserve: false decides what a reserving launch would advertise and writes nothing, even where a reservation would fail', async () => {
      const store = index.ownerChannel;
      const failing = new Proxy(store, { get: (target, key) => (key === 'reserveLaunch' ? () => { throw new Error('the index is read-only'); } : Reflect.get(target, key, target)) });
      launchesWith({ modRoute: true, store: failing as typeof store });
      installToHumanPlugin(configHome, { declares: true });
      const { spec: decided, record: decision } = await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null }, { reserve: false });
      expect(envOf(decided)[NATIVE_TO_HUMAN_ENV]).toBe('9');
      expect(decision).toMatchObject({ advertised: 9, reserved: false });
      expect(index.ownerChannel.session(record)?.advertised ?? null).toBeNull();
    });

    it('the reservation of a 9 cannot be written: the launch’s settings env carries 8, and the decision records 8', async () => {
      const store = index.ownerChannel;
      const failing = new Proxy(store, { get: (target, key) => (key === 'reserveLaunch' ? () => { throw new Error('the index is read-only'); } : Reflect.get(target, key, target)) });
      launchesWith({ modRoute: true, store: failing as typeof store });
      installToHumanPlugin(configHome, { declares: true });
      const { spec: decided, record: decision } = await decide();
      expect(envOf(decided)[NATIVE_TO_HUMAN_ENV]).toBe('8');
      expect(decision).toMatchObject({ advertised: 8, reserved: false });
      ownerChannelLaunched(s, decision, { launchId: 'l1', at: AT });
      const row = index.ownerChannel.session(record)!;
      expect(row).toMatchObject({ launchId: 'l1', advertised: null });
      expect(advertisementOf(row, 'l1')).toEqual({ known: true, number: 8, plugin: null }); // read from desired: the 8 it carried
    });

    // §A, "Two slots" (the architect's cases 1 and 3)
    it('two relaunches refused in a row: the running launch still reads its own bound 9 and draws by the mod', async () => {
      launchesWith({ modRoute: true });
      installToHumanPlugin(configHome, { declares: true });
      ownerChannelLaunched(s, (await decide()).record, { launchId: 'l1', at: AT }); // the running launch, at 9, bound
      await decide(); // reserved at 9; the host refuses it
      launchesWith({ modRoute: false }); // the cutover's switch off
      await decide(); // reserved at 8; refused again
      const row = index.ownerChannel.session(record)!;
      expect(row.advertised).toEqual({ launchId: null, number: 8, plugin: true, at: AT, prior: { launchId: 'l1', number: 9, plugin: true } });
      expect(advertisementOf(row, 'l1')).toEqual({ known: true, number: 9, plugin: true });
      expect(drawnBy(advertisementOf(row, 'l1'), { launchId: 'l1', process: 'ready' }, { present: true, declares: true })).toBe('mod');
    });

    it('a relaunch that the host accepts reads its own, and nothing reads the launch before it', async () => {
      launchesWith({ modRoute: false }); // the cutover's switch off
      installToHumanPlugin(configHome, { declares: true });
      ownerChannelLaunched(s, (await decide()).record, { launchId: 'l1', at: AT }); // at 8, bound
      launchesWith({ modRoute: true });
      ownerChannelLaunched(s, (await decide()).record, { launchId: 'l2', at: AT }); // at 9, accepted and bound
      const row = index.ownerChannel.session(record)!;
      expect(row.advertised).toEqual({ launchId: 'l2', number: 9, plugin: true, at: AT });
      expect(advertisementOf(row, 'l2')).toEqual({ known: true, number: 9, plugin: true });
      expect(advertisementOf(row, 'l1')).toEqual({ known: false });
    });

    it('carries TO_HUMAN_FOLD_SUMMARIES=off in every launch decided while the switch is off, whatever the lane, and none while it is on', async () => {
      launchesWith({ modRoute: true });
      installToHumanPlugin(configHome, { declares: true });
      for (const [lane, number] of [[true, '9'], [false, undefined]] as const) {
        appEnabled = lane;
        index.ownerChannel.setFoldSummaries(true);
        const on = await ownerChannelLaunch(s, spec({ extraSettings: { env: { [FOLD_SUMMARIES_ENV]: 'off' } } }), { kind: 'new', transcriptOf: null });
        expect(envOf(on.spec)[FOLD_SUMMARIES_ENV], `on, lane ${lane}`).toBeUndefined();
        expect(envOf(on.spec)[NATIVE_TO_HUMAN_ENV]).toBe(number);
        expect(on.record).toMatchObject({ summariesOff: false });
        index.ownerChannel.setFoldSummaries(false);
        const off = await decide();
        expect(envOf(off.spec)[FOLD_SUMMARIES_ENV], `off, lane ${lane}`).toBe('off');
        expect(envOf(off.spec)[NATIVE_TO_HUMAN_ENV]).toBe(number);
        expect(off.record).toMatchObject({ summariesOff: true });
      }
      launchesWith({ modRoute: false }); // the cutover's switch off
      appEnabled = true;
      expect(envOf((await decide()).spec)).toEqual({ [NATIVE_TO_HUMAN_ENV]: '8', [SUBAGENT_MESSAGES_ENV]: '1', [FOLD_SUMMARIES_ENV]: 'off' });
    });

    it('reads the switch once, when the launch is decided: a write while it is decided is the next launch’s', async () => {
      let release: (declares: boolean) => void = () => {};
      let reading = 0;
      launchesWith({
        readDeclaration: (): Promise<boolean> => {
          reading += 1;
          return new Promise<boolean>((resolve) => {
            release = resolve;
          });
        },
      });
      installToHumanPlugin(configHome, { declares: true });
      const deciding = decide();
      await vi.waitFor(() => expect(reading).toBe(1), { timeout: 2_000, interval: 5 });
      index.ownerChannel.setFoldSummaries(false); // written while the launch waits on the declaration's read
      release(true);
      const first = await deciding;
      expect(envOf(first.spec)[FOLD_SUMMARIES_ENV]).toBeUndefined();
      const second = decide();
      await vi.waitFor(() => expect(reading).toBe(2), { timeout: 2_000, interval: 5 });
      release(true);
      expect(envOf((await second).spec)[FOLD_SUMMARIES_ENV]).toBe('off');
    });
  });

  describe('the mismatch check (Design §2)', () => {
    it('records the engine’s style at the decided launch’s first live init, and decides the next launch by it', async () => {
      style(configHome); // the resolver reads the plugin's style
      const first = await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null });
      expect(first.record).toMatchObject({ style: PLUGIN_STYLE, decidedBy: PLUGIN_STYLE, desired: 'external-style-plus-supplement' });
      launches.launched(first.record!, { launchId: 'l1', at: AT });
      launches.observe(record, [init('default', null)]); // a backfill's init is no observation
      expect(index.ownerChannel.session(record)).toMatchObject({ observedStyle: null, styleMismatch: false });
      launches.observe(record, [init(null)]); // null reads as the default
      expect(index.ownerChannel.session(record)).toMatchObject({ style: PLUGIN_STYLE, observedStyle: 'default', styleMismatch: true });
      launches.observe(record, [init(PLUGIN_STYLE, 2)]); // only the first init after the launch counts
      expect(index.ownerChannel.session(record)).toMatchObject({ observedStyle: 'default', styleMismatch: true });

      // the settings still read the plugin's style: the next decision goes by the engine's "default", the resolver's kept
      const second = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
      expect(second.record).toMatchObject({ style: PLUGIN_STYLE, decidedBy: 'default', desired: 'off', appended: false });
    });

    it('a persistent misreading keeps deciding by the engine’s name, launch after launch, without alternating', async () => {
      style(configHome); // the resolver reads the plugin's style; the engine keeps reporting the default
      const first = await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null });
      expect(first.record).toMatchObject({ style: PLUGIN_STYLE, desired: 'external-style-plus-supplement', appended: true });
      launches.launched(first.record!, { launchId: 'l1', at: AT });
      launches.observe(record, [init('default', 1)]);

      transcript(configHome, TO_HUMAN_SUPPLEMENT); // launch 1 recorded the supplement
      for (const [n, recorded] of [[2, SUPP], [3, 'none'], [4, 'none']] as const) {
        const next = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
        // decided by the engine's "default" each time: the lane is off, the supplement switched off once and never again
        expect(next.record).toMatchObject({ style: PLUGIN_STYLE, decidedBy: 'default', desired: 'off', recorded, appended: false, snapshotOff: recorded === SUPP, applied: 'off' });
        launches.launched(next.record!, { launchId: `l${n}`, at: AT });
        launches.observe(record, [init('default', n)]); // the engine agrees with the name the launch decided by, never with the resolver
        expect(index.ownerChannel.session(record)).toMatchObject({ style: PLUGIN_STYLE, observedStyle: 'default', styleMismatch: true });
        if (recorded === SUPP) recordSnapshot(configHome, null); // the session renders anew and records no text of MAWS's
      }
    });

    it('a settings change the engine then reports alike clears the mismatch, and the settings decide again', async () => {
      localStyle(configHome, 'brief', 1); // the resolver reads "brief", which carries no lane
      const first = await ownerChannelLaunch(s, spec(), { kind: 'new', transcriptOf: null });
      expect(first.record).toMatchObject({ style: 'brief', desired: 'off' });
      launches.launched(first.record!, { launchId: 'l1', at: AT });
      launches.observe(record, [init('default', 1)]);
      transcript(configHome, null);

      // the owner selects the plugin's style, and the engine reads it as the resolver does
      style(configHome);
      const second = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
      expect(second.record).toMatchObject({ style: PLUGIN_STYLE, decidedBy: 'default', desired: 'off' }); // agreement not yet observed
      launches.launched(second.record!, { launchId: 'l2', at: AT });
      launches.observe(record, [init(PLUGIN_STYLE, 2)]);
      expect(index.ownerChannel.session(record)).toMatchObject({ style: PLUGIN_STYLE, observedStyle: PLUGIN_STYLE, styleMismatch: false });

      const third = await ownerChannelLaunch(s, resumeSpec(), { kind: 'resume', transcriptOf: record });
      expect(third.record).toMatchObject({
        style: PLUGIN_STYLE, decidedBy: PLUGIN_STYLE, desired: 'external-style-plus-supplement', recorded: 'none', snapshotOff: true, applied: 'external-style-plus-supplement',
      });
    });

    it('ignores an init for a session with no decided launch awaiting one', () => {
      launches.observe(record, [init('Explanatory')]);
      expect(index.ownerChannel.session(record)).toBeNull();
    });
  });
});
