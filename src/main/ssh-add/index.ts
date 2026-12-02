// Checking a machine and installing mawsd on it (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, Interfaces 5; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). Given an open SSH session, main reads a machine's facts,
// decides what is supported, fetches and verifies this build's pack, copies it, installs it with no sudo and sees mawsd
// answer with this build. It knows nothing of the org, the enrollment, IPC or the renderer.
export { remoteCommand, unquotable } from './commands';
export { installMawsd, releaseCommit, type InstallDeps, type Installed as InstallOutcome } from './install';
export { PACKS_BASE, packSource, tagFor, type FetchedPack, type PackSource, type PackSourceDeps } from './packs';
export { orderBuilds, PROBE_SCRIPT, probeMachine, readProbe, refuseMachine, targetOf } from './probe';
export { isMachineFailure, machineFailure } from './types';
export type { Identity, Installed, InstallFailureReason, InstallProgress, MachineFacts, MachineFailure, MachineRefusalReason, Manifest, ManifestPack, PackArch } from './types';
