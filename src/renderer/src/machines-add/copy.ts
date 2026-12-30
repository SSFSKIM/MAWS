// The words of Add machine… over SSH (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// §12, §13, A21, A34, Interfaces 8, and Decision Log 41 and 42; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). Every string the picker, the sheet and ssh's question dialogs
// draw is here, as the spec gives it, the failures as one table keyed by reason. The enrollment's own words stay the Org
// page's (`ORG` in settings-tab/copy.ts): the name's label and note, the key fields, the refusals and problems, and the
// note beside a pending approval.
import type { SshAddStatus, StepId } from '@shared/ipc/schema/ssh';
import { ORG } from '../settings-tab/copy';

type Status = NonNullable<SshAddStatus>;
type Failure = NonNullable<Status['failure']>;

export const ADD = {
  // the picker (§2, §13)
  pickerTitle: 'Add a machine',
  search: 'Search hosts…',
  group: 'SSH Config',
  enrolledAs: (name: string) => `Enrolled as ${name}`,
  update: 'Update mawsd',
  noHosts: 'No hosts in ~/.ssh/config',
  noMatch: 'No host matches',
  connect: '+ Connect to SSH Host…',
  typedPlaceholder: 'user@host',
  typedRefused: 'Type a host as user@host or user@host:port.',
  withCode: 'Enroll with a code…',
  unread: '~/.ssh/config couldn’t be read.',
  // the sheet (§4, §13)
  addTitle: (host: string) => `Add ${host}`,
  updateTitle: (host: string) => `Update mawsd on ${host}`,
  steps: { connecting: 'Connecting', checking: 'Checking the machine', installing: 'Installing mawsd', enrolling: 'Enrolling', approving: 'Approve', done: 'Done' } satisfies Record<StepId, string>,
  downloading: (a: string, b: string) => `Downloading mawsd… ${a} of ${b} MB`,
  copying: (host: string, a: string, b: string) => `Copying to ${host}… ${a} of ${b} MB`,
  installingLine: 'Installing…',
  // the same two lines where the size is not known: §13's words before their counts
  downloadingSize: 'Downloading mawsd…',
  copyingSize: (host: string) => `Copying to ${host}…`,
  // the name step (A9)
  willInstall: (host: string) => `MAWS installs mawsd in your home folder on ${host}, then enrolls it.`,
  nothingInstalled: (host: string) => `${host} already runs mawsd. Nothing is installed.`,
  install: 'Install',
  enroll: 'Enroll',
  // A21
  noClaude: (host: string) => `Claude Code isn’t installed on ${host}`,
  claudeCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
  // the keys (A30)
  keysMatch: 'Keys match',
  // the ends (§13)
  added: (name: string) => `Added ${name}.`,
  already: (host: string, name: string) => `${host} is already enrolled as ${name}.`,
  current: (host: string) => `mawsd on ${host} is up to date.`,
  updated: (host: string) => `Updated mawsd on ${host}.`,
  unsynced: 'It connects when it next reads the org.',
  // the questions (A13, A14, §13)
  hostKeyTitle: (origin: string) => `Connect to ${origin} for the first time?`,
  hostKeyBody: 'MAWS hasn’t connected to this machine before. If this is the fingerprint you expect, ssh adds it to your known_hosts and won’t ask again.',
  hostKeyNotKept: 'Your SSH config doesn’t keep this host’s key, so MAWS asks each time.',
  hostKeyCheck: (type: string) => `To check, run on that machine: ssh-keygen -lf /etc/ssh/ssh_host_${type}_key.pub`,
  trust: 'Trust and connect',
  passwordTitle: (origin: string) => `${origin} is asking for your password`,
  passphraseTitle: (key: string) => `Passphrase for ${key}`,
  notSaved: 'MAWS doesn’t save it.',
  localKey: 'This unlocks a key on this Mac.',
  passwordAgain: 'That password wasn’t accepted.',
  passphraseAgain: 'That passphrase wasn’t accepted.',
  asks: (origin: string) => `${origin} asks:`,
  unknownAsks: (host: string) => `An SSH server on the way to ${host} asks:`,
  fromServer: 'From the server',
  onTheWay: (host: string) => `It is on the way to ${host}.`,
  // buttons (§13)
  cancel: 'Cancel',
  close: 'Close',
  done: 'Done',
  tryAgain: 'Try again',
  endAndGoOn: 'End it and go on', // RW11 H3
  takeName: (name: string) => `Use ${name}`, // RW11 H3: a free name near one another computer had
  approve: 'Approve…',
  continue: 'Continue',
  connectButton: 'Connect',
  // the owner's coordinator's rulings (M6's review): a linked machine that isn't up, in the reason slot greyed rows use;
  // a failed `ssh.*` call in these dialogs, under the control that sent it
  notConnected: 'Not connected',
  couldNot: 'MAWS couldn’t do that. Try again.',
  copy: 'Copy',
  technical: 'Technical details',
} as const;

/** The values a failure's words take: the run's host, and the failure's own (`failure.values`, Interfaces 6). */
export type Values = Readonly<Record<string, string | undefined>> & { host: string };

const name = (v: Values) => v.name ?? v.host;

/** One reason of §12: its title and its one fix (null: the title says it all). */
type Words = { title(v: Values): string; fix: ((v: Values) => string | null) | null };

// A user name the linger card may put in a command the person runs: one shell word, as useradd's own default rule (and
// systemd's) allows, up to 32. The name comes from the machine's own answer, so anything else gets the card without it.
const USER_NAME = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;

// What ssh named (`[host]:port`, a known_hosts path) as one POSIX shell word for a command the person pastes: zsh would
// read `[host]:port` as a glob, and a path may hold a space.
const shellWord = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** §12's table, keyed by reason, and the run's three reasons that carry the org's own (Interfaces 6). */
export const FAILURES: Record<string, Words> = {
  'no-such-host': { title: (v) => `Can’t find ${v.host}`, fix: () => 'Check the name, or connect to your VPN if it’s an internal one.' },
  unreachable: { title: (v) => `Can’t reach ${v.host}`, fix: () => 'Check that it’s on and that your network or VPN reaches it.' },
  'refused-port': { title: (v) => `${v.host} isn’t accepting SSH connections`, fix: () => 'Check that an SSH server runs there, and the port.' },
  auth: { title: (v) => `${v.host} didn’t accept your sign-in`, fix: () => 'Check the user name, and that your key is in authorized_keys there.' },
  'host-key-refused': { title: (v) => `${v.origin ?? v.host} wasn’t trusted`, fix: () => 'Nothing was connected or saved.' },
  // the command only for the entry and the file ssh itself named; neither is ever guessed from the alias
  'host-key-changed': {
    title: (v) => `${v.host}’s host key has changed`,
    fix: (v) =>
      v.file && v.hostname
        ? `If you expected this, remove the old key with ssh-keygen -f ${shellWord(v.file)} -R ${shellWord(v.hostname)}, then try again. If not, don’t connect.`
        : 'If you expected this, remove the old key from your known_hosts, then try again. If not, don’t connect.',
  },
  'host-key-strict': { title: (v) => `${v.host}’s key isn’t in your known_hosts`, fix: () => 'Your SSH config refuses hosts it doesn’t know. Connect to it once in a terminal, then try again.' },
  cancelled: { title: () => 'Sign-in cancelled', fix: () => 'Nothing was installed.' },
  'connection-lost': { title: (v) => `The connection to ${v.host} closed`, fix: () => 'Try again.' },
  unsupported: { title: (v) => `${v.host} isn’t supported`, fix: (v) => `mawsd runs on Linux (x64 or arm64) and on a Mac with MAWS. ${v.host} is ${v.os ?? ''} ${v.arch ?? ''}.` },
  'old-glibc': {
    title: (v) => `${v.host}’s Linux is too old for mawsd`,
    fix: (v) => (v.libc === 'musl' ? 'It uses musl, which mawsd doesn’t support.' : `It has glibc ${v.found ?? ''}; mawsd needs ${v.floor ?? ''} or newer.`),
  },
  'no-user-manager': { title: (v) => `${v.host} can’t keep mawsd running`, fix: () => 'mawsd needs systemd’s user services, which a container usually doesn’t have.' },
  'other-profile': { title: (v) => `${v.host} runs mawsd under another profile`, fix: () => 'Uninstall that one there (mawsd uninstall), then try again.' },
  'unusual-home': { title: (v) => `MAWS can’t install in your home folder on ${v.host}`, fix: () => 'Its path has a character the shell there would misread. Enroll with a code.' },
  'no-room': { title: (v) => `${v.host} has no room for mawsd`, fix: (v) => `It needs ${v.n ?? ''} MB free in your home folder there.` },
  'mac-no-maws': { title: (v) => `Install MAWS on ${v.host}, then try again`, fix: null },
  'mac-not-running': { title: (v) => `Open MAWS on ${v.host}, then try again`, fix: null },
  certified: { title: (v) => `${name(v)} is already a machine here`, fix: () => 'It was added through a delegation, which also re-enrolls it.' },
  'other-org': { title: (v) => `${v.host} belongs to another org`, fix: (v) => `It is enrolled in ${v.org ?? ''}. It has to leave that org first, from a Mac signed in there.` },
  'listed-differs': { title: (v) => `${name(v)} is in your org with another key`, fix: (v) => `If ${v.host} is that machine, remove ${name(v)} under Settings › Org › Machines, then add it again.` },
  'left-enrolled': {
    title: (v) => `${v.host} is enrolled with the hub as ${name(v)}, but your org doesn’t list it`,
    // RW11 H3: ended on the person's press where the hub ends one
    fix: (v) =>
      v.canEnd === undefined
        ? 'An earlier try to add it wasn’t finished, and the hub couldn’t be asked to end it, or is older than this MAWS.'
        : v.mine !== undefined
          ? 'Your earlier try to add it wasn’t finished. You can end that one and go on.'
          : 'An earlier try to add it wasn’t finished. You can end that one and go on; if someone is still working on it, theirs stops.',
  },
  'listed-there': { title: (v) => `${v.host} says it is in your org as ${name(v)}, but this Mac doesn’t see it`, fix: () => 'This Mac’s copy of the org may be behind. Check Settings › Org, then try again.' },
  'sign-pending': { title: () => 'A signed change is still waiting for the hub', fix: () => 'It settles by itself; Settings › Org shows it as pending. Then try again.' },
  'other-machine': { title: (v) => `${v.host} is no longer ${name(v)}`, fix: () => 'The machine at this address has another identity. Add it as a new machine.' },
  newer: { title: (v) => `mawsd on ${v.host} is newer than this app`, fix: () => 'Update MAWS on this Mac.' },
  incomparable: { title: (v) => `mawsd on ${v.host} is a build MAWS can’t compare with this app`, fix: () => 'Nothing was changed. Update it from the Mac that installed it.' },
  'unknown-release': {
    title: (v) => `mawsd on ${v.host} was installed before MAWS could compare builds`,
    fix: (v) => `Nothing was changed. It was built there from a checkout: update that checkout and run devenv/setup.sh on ${v.host} once.`,
  },
  'no-pack': { title: () => 'This build of MAWS has no mawsd for Linux', fix: () => 'Update MAWS, then try again.' },
  download: { title: () => 'Couldn’t download mawsd', fix: () => 'Check this Mac’s internet connection, then try again.' },
  damaged: { title: () => 'The mawsd download was damaged', fix: () => 'Try again.' },
  copy: { title: (v) => `Copying mawsd to ${v.host} didn’t finish`, fix: () => 'Check the connection, then try again.' },
  linger: { title: (v) => `mawsd would stop when you log out of ${v.host}`, fix: (v) => (USER_NAME.test(v.user ?? '') ? `On ${v.host}, run sudo loginctl enable-linger ${v.user}, then try again.` : null) },
  install: { title: (v) => `mawsd couldn’t be installed on ${v.host}`, fix: () => 'Try again.' },
  'not-started': { title: (v) => `mawsd didn’t start on ${v.host}`, fix: () => 'Try again.' },
  'hub-unreachable': { title: (v) => `${v.host} can’t reach the hub`, fix: (v) => `It needs outbound HTTPS to ${v.hub ?? ''}.` },
  'hub-name-taken': { title: (v) => `The hub already has a machine named ${name(v)}`, fix: () => 'Choose another name.' },
  'hub-refused': { title: (v) => `The hub refused ${v.host}`, fix: () => 'Try again.' },
  enroll: { title: (v) => `${v.host} couldn’t be enrolled`, fix: () => 'Try again.' },
  'no-key': { title: (v) => `MAWS couldn’t check ${v.host}’s key`, fix: () => 'Try again.' },
  'keys-mismatch': { title: () => 'The keys don’t match', fix: (v) => `The key the hub shows isn’t the one on ${v.host}. Nothing was signed. If it happens again, don’t add this machine.` },
  'install-stopped': { title: () => 'Stopped', fix: (v) => `mawsd may still finish installing on ${v.host}. Pick ${v.host} again to enroll it.` },
  stopped: { title: () => 'Stopped', fix: null }, // its fix is A34's words for what is known, which every failure after the code carries
  // §12's last paragraph: the enrollment's own ends keep their words
  'enroll-problem': { title: (v) => (ORG.enrollProblems as Record<string, string>)[v.reason ?? ''] ?? ORG.notEnrolled, fix: null },
  'start-refused': {
    title: (v) => (v.as !== undefined ? ORG.computerHeld(v.host ?? '', v.as) : ((ORG.enrollRefusals as Record<string, string>)[v.reason ?? ''] ?? ORG.notEnrolled)),
    fix: (v) => {
      if (v.canEnd === undefined) return null;
      if (v.mine !== undefined) return 'You began it, here or on another Mac. It isn’t approved yet. You can end it and go on.';
      return `${v.by === undefined ? 'It' : `${v.by} began it. It`} isn’t approved yet. You can end it and go on; theirs then stops.`;
    },
  },
  'sign-refused': { title: () => ORG.notEnrolled, fix: (v) => (ORG.signReasons as Record<string, string>)[v.reason ?? ''] ?? '' },
};

/** A failure's title and fix; a reason the table lacks reads as the connection's, the run's own catch-all (§12). */
export function failureWords(failure: Pick<Failure, 'reason' | 'values'> & Partial<Pick<Failure, 'canEnd'>>, host: string): { title: string; fix: string | null } {
  const words = FAILURES[failure.reason] ?? FAILURES['connection-lost']!;
  const values: Values = { ...failure.values, host, ...((failure.canEnd?.length ?? 0) > 0 ? { canEnd: 'yes' } : {}) };
  return { title: words.title(values), fix: words.fix === null ? null : words.fix(values) };
}

/** A34's words for what a stopped run left: two sentences, each its own line. */
export function leftWords(left: NonNullable<Failure['left']>, host: string, machine: string): [string, string] {
  switch (left) {
    case 'signed-fork':
      return ['Signed, but the hub holds another state at that version.', 'Settle or discard it under Settings › Org.'];
    case 'unsigned':
      return [`${host} is enrolled with the hub as ${machine}, but it isn’t in your org. Nothing was signed.`, `The hub keeps ${machine} for this attempt: it is older than this MAWS, which can’t clear it there.`];
    case 'unsure':
      return [`MAWS can’t tell whether ${machine} was signed in.`, 'Check Settings › Org on this Mac: it is there, pending, or neither.'];
    // RW11 H3
    case 'ended':
      return ['Nothing was signed, and the hub keeps nothing of this attempt.', `The name ${machine} is free again.`];
    case 'unended':
      return ['Nothing was signed. MAWS couldn’t tell the hub yet that this attempt is over.', `It tells it when it next connects; until then the hub keeps ${machine} for it, a day at most.`];
    case 'unknown':
      return [`MAWS can’t tell how far ${host} got.`, 'Pick it again: the check will say.'];
  }
}

/** A34's done (pending), by what the signed state waits on (Decision Log 42). */
export function pendingWords(waits: 'retrying' | 'blocked' | 'refused'): [string, string] {
  const first = 'Signed. The hub hasn’t confirmed it yet.';
  if (waits === 'retrying') return [first, 'It settles by itself; Settings › Org shows it as pending.'];
  if (waits === 'blocked') return [first, 'Settings › Org shows it as pending.'];
  return [first, 'Settings › Org shows why the hub refused it.'];
}

/** MB are 10^6 bytes (Interfaces 5); whole numbers on the quiet line. */
export const megabytes = (bytes: number): string => String(Math.round(bytes / 1_000_000));
