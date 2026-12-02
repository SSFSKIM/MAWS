// The SSH connection's shared types (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, Interfaces 4; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
import type { ChildProcess, SpawnOptions } from 'node:child_process';

/** What the person picked: an alias of their SSH config, or a target they typed (A7, A8). */
export type SshTarget = { kind: 'alias'; alias: string } | { kind: 'typed'; user: string | null; host: string; port: number | null };

export type SshSpawn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

/** The process facts the module runs on, injected so a test drives a fake `ssh` and a live test the real one. */
export interface SshDeps {
  program: string; // /usr/bin/ssh in the product (A10, SSH_PROGRAM)
  configFile?: string | null; // a test's `-F` for the master and the evaluation; the product passes none, so ssh reads the person's
  spawn: SshSpawn;
  env: NodeJS.ProcessEnv; // the app's, with SSH_AUTH_SOCK from the login shell (sshEnvironment)
  tmpDir?: string; // where the run's private directory is made; the system temporary directory by default
  node?: string; // the binary the askpass helper runs under as Node (ELECTRON_RUN_AS_NODE=1); this process's by default
}

/** ssh's own evaluation of the master's command for the picked host (A11). `floor` is what the master is given. */
export type ResolvedHost = { hostname: string; user: string; port: number; proxyJump: string | null; floor: 'yes' | 'ask'; keepsHostKeys: boolean };

/** Who a question concerns (A13): a host on the way (the destination or a jump), this Mac's own key, or nobody known. */
export type PromptOrigin = { kind: 'host'; host: string; destination: boolean } | { kind: 'this-mac' } | { kind: 'unknown' };

export type SshPrompt =
  | { kind: 'host-key'; origin: PromptOrigin; keyType: string | null; fingerprint: string | null; kept: boolean | null; text: string }
  | { kind: 'passphrase'; origin: { kind: 'this-mac' }; key: string; again: boolean }
  | { kind: 'password'; origin: PromptOrigin; again: boolean }
  | { kind: 'challenge'; origin: PromptOrigin; text: string; again: boolean }
  | { kind: 'confirm' | 'notice'; text: string };

/** A16's three forms, and nothing else: the remote account's login shell is unknown. */
export type RemoteCommand = { program: string; args: string[] } | { sh: string } | { script: string };

export type SshFailureReason =
  | 'no-such-host'
  | 'unreachable'
  | 'refused-port'
  | 'auth'
  | 'host-key-refused'
  | 'host-key-changed'
  | 'host-key-strict'
  | 'cancelled'
  | 'connection-lost';

export type SshFailure = { reason: SshFailureReason; technical: string };

export interface SshSession {
  resolved: ResolvedHost;
  run(
    command: RemoteCommand,
    options?: { stdin?: Uint8Array | string | AsyncIterable<Uint8Array>; timeoutMs?: number; onProgress?(bytes: number): void },
  ): Promise<{ code: number; stdout: string; stderr: string }>;
  onLost(listener: (failure: SshFailure) => void): void;
  close(): Promise<void>;
}

/**
 * The question relay. `withdrawn` aborts when the question no longer stands: its helper went away (ssh moved on, or a
 * notice ended) or the opening was aborted. Answering null is a cancel.
 */
export type SshAsk = (prompt: SshPrompt, withdrawn: AbortSignal) => Promise<string | null>;
