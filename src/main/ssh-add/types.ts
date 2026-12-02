// Checking a machine and installing mawsd on it: the shared types (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, Interfaces 5; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).

/** A build's identity as the app and a release carry it (A35): the full commit, and its count on master or null. */
export type Identity = { sha: string; order: number | null };

/** What a Linux machine's `current` release is (A17): nothing; something with no readable identity; or its identity. */
export type Installed = { state: 'absent' } | { state: 'unknown' } | { state: 'identified'; identity: Identity };

export type Enrollment = 'none' | 'hub-confirmed' | 'org-listed';

/** A machine's facts, read by one script and two wrapper commands (A17). A fact that could not be read is null. */
export type MachineFacts = {
  os: string; // `uname -s` as printed: Linux, Darwin, …
  arch: string; // `uname -m` as printed: x86_64, aarch64, arm64, …
  user: string;
  home: string;
  homeWritable: boolean;
  freeBytes: number | null; // free space under the home
  libc: { kind: 'glibc'; version: string } | { kind: 'musl' } | null; // Linux only
  userManager: boolean | null; // a systemd user manager answers; Linux only
  linger: boolean | null; // Linux only
  unitProfile: string | null; // the profile mawsd.service is configured with: its manager's merged Environment; Linux only
  unitRunningProfile: string | null; // the profile a running mawsd.service's main process has; Linux only
  unitUnreadable: string | null; // what of mawsd.service could not be established, so its profile is not known (refused as A20's)
  profile: string; // the default profile directory, as mawsd computes it (src/shared/daemon/profile.ts)
  wrapper: string | null; // `<profile>/mawsd/bin/mawsd` when it is an executable file
  ref: string | null; // status's, else the identity file's
  installed: Installed; // Linux's `current`; a Mac has none
  status: { running: boolean; commit: string | null; ref: string | null } | null; // null: no wrapper
  keys: { enrollment: Enrollment; name: string | null; org: string | null; ref: string; delegated: boolean; keyId: string | null } | null; // null: not read (no wrapper, not running, or no answer this reads)
  claude: boolean | null; // null: the login shell's lookup did not finish in its bound, so not known (not "not installed")
  unusualPath: string | null; // why the home or the profile is what no command or line can carry (A16): a newline or a single quote, or a '!' under a csh login shell; null when it is not
  userland32: string | null; // why a Linux userland is not 64-bit, under whatever kernel (A18); null when it is or is not known
  diagnostic: string | null; // what a probe command that did not answer as it should printed, bounded
};

/** Everything the check step refuses before anything is copied (A16, A18, A20). */
export type MachineRefusalReason = 'unsupported' | 'old-glibc' | 'no-user-manager' | 'other-profile' | 'unusual-home' | 'mac-no-maws' | 'mac-not-running';

/** The pack's and the install's failures (§12), and what an `--if-newer` install refuses. */
export type InstallFailureReason =
  | 'no-pack'
  | 'download'
  | 'damaged'
  | 'no-room'
  | 'copy'
  | 'linger'
  | 'install'
  | 'not-started'
  | 'newer'
  | 'incomparable'
  | 'unknown-release'
  | 'no-user-manager';

/**
 * A failure of this module: §12's reason, the values its words take (glibc's found and floor, the MB needed, the user to
 * run lingering for), and the technical text. Nothing in this module carries a secret, so `technical` is what the
 * failing program printed, bounded.
 */
export type MachineFailure = { reason: MachineRefusalReason | InstallFailureReason; values: Record<string, string>; technical: string };

export function machineFailure(reason: MachineFailure['reason'], values: Record<string, string> = {}, technical = ''): MachineFailure {
  return { reason, values, technical };
}

export function isMachineFailure(value: unknown): value is MachineFailure {
  return typeof value === 'object' && value !== null && typeof (value as MachineFailure).reason === 'string' && typeof (value as MachineFailure).values === 'object' && typeof (value as MachineFailure).technical === 'string';
}

/** One pack of the manifest (Interfaces 1). */
export type ManifestPack = { file: string; sha256: string; bytes: number; unpackedBytes: number; release: string; glibc: string };

export type Manifest = {
  version: 1;
  commit: string;
  committedAt: string;
  order: number | null;
  packs: { 'linux-x64': ManifestPack; 'linux-arm64': ManifestPack };
};

export type PackArch = 'x64' | 'arm64';

/** A phase's progress, for the sheet's quiet line (Interfaces 6, `progress`). */
export type InstallProgress = { phase: 'download' | 'copy' | 'install'; done: number; total: number | null };
