// The SSH connection (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, Interfaces 4; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
// It lists the config's aliases without running anything, resolves a picked host, parses a typed target, opens a master
// with the floor under the host check, relays ssh's questions with their origin, runs commands as channels that fail
// closed, stops at any moment, and names why a connection failed. It knows nothing of mawsd, packs or the org.
export { listConfigHosts, type ConfigFs, type ConfigHost } from './config-hosts';
export { classifySshFailure } from './failures';
export { resolveHost } from './resolve';
export { endSshNow, openSshSession, SSH_PROGRAM, SshTimeout, sshEnvironment } from './session';
export { parseTypedTarget } from './target';
export type { PromptOrigin, RemoteCommand, ResolvedHost, SshAsk, SshDeps, SshFailure, SshFailureReason, SshPrompt, SshSession, SshSpawn, SshTarget } from './types';
