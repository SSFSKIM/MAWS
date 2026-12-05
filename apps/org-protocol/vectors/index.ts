// The committed vectors (generate.ts writes them) and their replay. Consumers replay them in their own runtime:
//
//     import { replayVectors, VECTORS } from 'org-protocol/vectors';
//     expect(await replayVectors(VECTORS)).toEqual([]);
//
// VECTOR_KEYS holds the scenario's test keys (private JWKs included) for suites that sign beyond the vectors.
//
// PROJECT_RULE is the project registry's shared rule vectors (project-rule.json, hand-written; Interfaces §B of
// docs/doperpowers/plans/2026-11-10-project-registry.md), which sminos vendors and MAWS's harness runs.
//
// CHANNEL_RULE is sminos's declared channels and threads as both sides read them (channel-rule.json, hand-written;
// Interfaces §B of docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md): the channel id's vectors and the reader
// rule's `retired` cases, which sminos vendors and MAWS's suites run.
import type { KeyName, VectorSet } from './scenario.ts';
import channelRule from './channel-rule.json' with { type: 'json' };
import keys from './keys.json' with { type: 'json' };
import rule from './project-rule.json' with { type: 'json' };
import storeBrowser from './store-browser.json' with { type: 'json' };
import type { BrowserPress } from './store-replay.ts';
import vectors from './vectors.json' with { type: 'json' };

export type VectorKey = { pub: string; kid: string; jwk: JsonWebKey };

export const VECTORS = vectors as unknown as VectorSet;
export const VECTOR_KEYS = keys.keys as unknown as Record<KeyName, VectorKey>;

/** A path relative to a case's fresh directory. */
type RulePath = string;
export type RuleEntry =
  | { dir: RulePath }
  | { repo: RulePath; remote?: string; remotes?: Record<string, string> }
  | { worktree: RulePath; of: RulePath }
  | { smns: RulePath; project: string; name?: string; hub?: true | false | 'other-org' }
  | { symlink: RulePath; to: RulePath };
export type RuleStatement = { path: RulePath; minted?: string; linked?: string; removed?: true; replaced?: true };
export type RuleAsk = { dir: RulePath; project: string | { remote: string } | 'machine'; by: 'link' | 'minted' | 'smns' | 'remote' | 'machine'; at?: RulePath };
export type RuleCase = { name: string; platform?: 'darwin' | 'linux'; under?: string; tree: RuleEntry[]; statements: RuleStatement[]; ask: RuleAsk[] };
export type AnchorCase = {
  name: string;
  anchor: { dev: string; ino: string; birth: string };
  reading: { dev: string; ino: string; birthNs?: string; birthSeconds?: number };
  same: boolean;
};
export type ProjectRuleVectors = { about: string; version: number; org: string; machine: string; cases: RuleCase[]; anchors: AnchorCase[] };
export const PROJECT_RULE = rule as unknown as ProjectRuleVectors;

export type ChannelIdCase = { id: string; channel: boolean; why: string };
/** One lifecycle event of a `retired` case: only the fields the reader rule reads. */
export type ChannelRuleEvent = { kind: 'joined' | 'retired'; reason?: string; thread?: string };
export type ChannelRetiredCase = { name: string; steps: { event: ChannelRuleEvent; member: boolean }[] };
export type ChannelRuleVectors = { about: string; version: number; ids: ChannelIdCase[]; retired: ChannelRetiredCase[] };
export const CHANNEL_RULE = channelRule as unknown as ChannelRuleVectors;
export { A, B, KEY_NAMES, ORG, PROJECT, REF_MINI, REF_NEWCOMER, REF_VM1, REF_VM_BUILD, type Case, type DualCase, type EnrollmentCase, type KeyName, type PairingVector, type ProvisioningVector, type VectorSet } from './scenario.ts';
export { replayVectors } from './replay.ts';

// The hosted store's fixtures (store.ts): its records, lists, calls and answers, the transcripts of the failures both
// sides agree on, and the presses real browsers signed (store-browser.json), which `replayBrowserPresses` verifies.
export const STORE_BROWSER = storeBrowser as unknown as { about: string; presses: BrowserPress[] };
export { pressTranscripts, STORE_FIXTURES, STORE_MEMBER_FIXTURES, STORE_MACHINE, STORE_ORG, STORE_OTHER, STORE_OWNER, STORE_PINNED, STORE_TRANSCRIPTS, type StoreStep, type StoreTranscript } from './store.ts';
export { replayBrowserPresses, type BrowserPress } from './store-replay.ts';
