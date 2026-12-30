// The run: adding a machine over SSH, or updating its mawsd (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, §4, §9, §10, §11, §12, A19, A21, A22, A28 to A30,
// A34, A36, Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// One run at a time, held in main, moved by §11's table: Connecting (one master, ssh's questions relayed to the sheet),
// Checking the machine (its facts, A18 to A20, and A19's table against the verified head, read again before any row that
// turns on the head not listing something), the name step (`ready`), Installing mawsd (this build's pack, with no sudo),
// Enrolling (the code minted by the enrollment as its `ssh` owner and written to one channel's stdin, never anywhere
// else), the keys compared over the same connection (A29), Approve (the signer's own confirmation and Touch ID, no press
// of the sheet's before them, A30), Done. An update runs Connecting, Checking, Installing, Done, and asks nothing of the
// org. Every continuation of an awaited step applies only while the run is still the current one and still at the step
// that started it (`at`). Every change of the run goes through `publish`, which emits the whole status.
//
// Secrets: the code is a local of `enroll` alone, written to the channel's stdin; an answer to ssh's question (a
// password, a passphrase, a challenge's reply) goes from `answer` to the helper, and is held with the run only to be
// taken out of every text the run lets out: a failure's values and Technical details, and each log line. What the machine
// prints after it signed in can carry an answer back (a login script, a sudo reply in an error), and so can a path built
// from what it reported (the upload directory under its home). After the code was written, nothing the machine printed is
// kept: its output is reduced to bounded fields (enroll-output.ts) and the details are composed from them; a connection
// failure's text is not kept either, since a channel's stderr is the machine's.
//
// A run that stops after the code says only what it knows and removes nothing (A34): it joins an approval in flight,
// then classifies the exact candidate by its ref and key against the verified head, read again, and the signer's slot,
// and says "nothing was signed" only when the signer was never asked or every answer it gave carried `kept: false`. It
// cancels its own enrollment generation (the scoped cancel) unless the candidate was found signed, closes the master and
// removes the run's directory; it unenrolls nothing, and calls no hub route of its own. Electron-free: the SSH session,
// the probe, the packs, the install, the enrollment port, the links, the clock and the sleep are injected.
import { isIP } from 'node:net';
import { machineNameKey } from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import type { SignResult } from '@shared/ipc/schema/org';
import type { SshAddStartInput, SshAddStartResult, SshAddStatus, SshNameResult, SshPromptShown, StepId } from '@shared/ipc/schema/ssh';
import { ADMIT_MS, REDEEM_BUDGET_MS } from '@shared/machine/enroll-budgets';
import type { MachineRef } from '@shared/machine/ref';
import type { EnrollPort } from '../org/enroll-port';
import { parseTypedTarget, SshTimeout, type SshAsk, type SshPrompt, type SshSession, type SshTarget } from '../ssh';
import { remoteCommand } from './commands';
import { enrollTechnical, readEnroll, readKeysReduced, readSync, type EnrollReading, type KeysReading } from './enroll-output';
import { installMawsd, type Installed as InstallOutcome } from './install';
import { buildCommit, hostText, listedLinks, type LinkHost, type LinkRecord, type Links } from './links';
import type { FetchedPack, PackSource } from './packs';
import { orderBuilds, probeMachine, refuseMachine, targetOf } from './probe';
import { decideA19, stepMarks, type Decision } from './table';
import { isMachineFailure, type Identity, type InstallProgress, type MachineFacts, type ManifestPack } from './types';

/** `enroll`'s channel: the redemption's and the admission's budgets, and room over the command line's own default. */
export const ENROLL_COMMAND_MS = REDEEM_BUDGET_MS + ADMIT_MS + 30_000;
/** A28: a result that is neither a success nor a known refusal is reconciled against `keys --json`, every 3 s, until 200 s after the code was written. */
export const RECONCILE_MS = 200_000;
export const RECONCILE_EVERY_MS = 3_000;
/** A29: the hub shows the candidate within 60 s of the machine's answer, or the run fails `no-key`. */
export const CANDIDATE_MS = 60_000;
const POLL_MS = 500;
/** The shortest answer taken out of what the run says (A15). */
const SCRUB_MIN = 4;
const KEYS_MS = 30_000;
const SYNC_MS = 60_000;

type Platform = 'linux' | 'darwin';
type Failure = NonNullable<NonNullable<SshAddStatus>['failure']>;
type Outcome = NonNullable<NonNullable<SshAddStatus>['outcome']>;
type Left = Failure['left'];

export interface SshAddDeps {
  port: EnrollPort;
  /** `openSshSession` over the app's ssh, in production. */
  open(target: SshTarget, ask: SshAsk, signal: AbortSignal): Promise<SshSession>;
  probe?(session: SshSession, redact: (text: string) => string): Promise<MachineFacts>;
  packs: PackSource;
  install?(session: SshSession, facts: MachineFacts, fetched: FetchedPack, onProgress: (progress: InstallProgress) => void, deps: { redact: (text: string) => string }): Promise<InstallOutcome>;
  /** This app's build identity (`__MAWS_SOURCE__`); null for a tree with no git. */
  app: Identity | null;
  links: Links;
  /** The build text a machine's handshake named, while its RL2 link is up (`MachineState.build`); null otherwise. */
  observedBuild?(ref: string): string | null;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  log(line: string): void;
}

export interface SshAddRun {
  /** A new run; refused `busy` while one is live, and, for an add, with `org.enroll.start`'s refusal or `sign-pending` before any process starts. Throws `TargetRefused` for a target that is not one. */
  start(input: SshAddStartInput, asker: ClientId): Promise<SshAddStartResult>;
  status(): SshAddStatus;
  checkName(input: { run: number; name: string }): Promise<SshNameResult>;
  /** Install or Enroll pressed at the name step: the name checked, then the run moves on. */
  install(input: { run: number; name: string }): Promise<SshNameResult>;
  answer(input: { run: number; prompt: number; answer: string | null }): void;
  approve(input: { run: number }): void;
  /** Cancel, or the sheet's close (§11): drops a run before the code, stops one after it; clears a run that ended. */
  cancel(input: { run: number }): Promise<void>;
  onChanged(listener: (status: SshAddStatus) => void): () => void;
  /** The app quitting, for good: no run starts after it; resolves once every run's master and askpass files are gone. */
  close(): Promise<void>;
}

/** A target that is not one (A7): no option, no whitespace, nothing but `[user@]host[:port]` typed. */
export class TargetRefused extends Error {}

/** A22: the name the field is prefilled with. */
export function prefillName(target: SshTarget): string {
  const raw = target.kind === 'alias' ? target.alias : isIP(target.host) !== 0 ? '' : target.host.split('.')[0]!;
  const name = raw.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 63);
  return name === '' || ['hub', 'legacy'].includes(name.toLowerCase()) ? '' : name;
}

type Ask = { id: number; prompt: SshPrompt; resolve(answer: string | null): void };

type Enrolling = {
  generation: number | null;
  /** The code went to the machine's stdin: from here a stop is A34's. */
  written: boolean;
  /** The run's own mint or generation was cancelled before the code was written. */
  cancelled: boolean;
  /** The machine's own `keys --json` showed an enrollment: evidence that it redeemed the code, and of nothing more. */
  redeemed: boolean;
  candidate: { name: string; ref: string; keyId: string; digest: string } | null;
  /** The machine's keys matched `candidate` (A29), recorded with the enrollment: only then may the signer be asked. */
  matched: boolean;
  /** How many times the signer was asked and gave no answer proving it stopped before its slot (`kept: false`). */
  unproven: number;
  approving: Promise<SignResult> | null;
};

type Run = {
  id: number;
  purpose: 'add' | 'update';
  target: SshTarget;
  host: string;
  asker: ClientId;
  link: LinkRecord | null;
  step: StepId | 'ready' | 'failed';
  steps: StepId[];
  asks: Ask[];
  /** The last question answered with a cancel, whose origin names a refused host key. */
  refusedOrigin: string | null;
  /** Each answer given on the run (A15), only to take it out of what the run says (`scrub`); never said or sent. */
  answers: Set<string>;
  ready: NonNullable<SshAddStatus>['ready'];
  progress: NonNullable<SshAddStatus>['progress'];
  keys: NonNullable<SshAddStatus>['keys'];
  approval: NonNullable<SshAddStatus>['approval'];
  outcome: Outcome | null;
  failure: Failure | null;
  abort: AbortController;
  /** The opening while it is under way: an aborted one rejects only once it has torn itself down. */
  opening: Promise<SshSession> | null;
  session: SshSession | null;
  /** The run's teardown, once begun: one per run, joined by quit. */
  released: Promise<void> | null;
  facts: MachineFacts | null;
  platform: Platform | null;
  arch: 'x64' | 'arm64' | null;
  pack: ManifestPack | null;
  name: string | null;
  /** RW11 H3: the enrollments in this run's way the person said to end (`failure.canEnd`), each once; `again`: one the machine still held, so its command takes `--replace`. */
  end: Set<string>;
  again: boolean;
  enroll: Enrolling | null;
  /** A stop is under way (a cancel after the code, the connection lost, a refusal): the first to finish the run wins. */
  finishing: boolean;
  /** An update's check found the linked machine at the address. */
  verified: boolean;
  /** The run recorded its link. */
  linked: boolean;
};

const SSH_REASONS = new Set(['no-such-host', 'unreachable', 'refused-port', 'auth', 'host-key-refused', 'host-key-changed', 'host-key-strict', 'cancelled', 'connection-lost']);
const sshFailureOf = (error: unknown): { reason: string; technical: string } | null =>
  typeof error === 'object' && error !== null && SSH_REASONS.has((error as { reason?: string }).reason ?? '') && typeof (error as { technical?: unknown }).technical === 'string' && !('values' in error)
    ? (error as { reason: string; technical: string })
    : null;

/** What a run may say of an error before the code was written: §12's reason, its values and the program's text. */
function failureOf(error: unknown): { reason: string; values: Record<string, string>; technical: string } {
  if (isMachineFailure(error)) return { reason: error.reason, values: error.values, technical: error.technical };
  const ssh = sshFailureOf(error);
  if (ssh !== null) return { reason: ssh.reason, values: {}, technical: ssh.technical };
  return { reason: 'connection-lost', values: {}, technical: error instanceof Error ? error.message : String(error) };
}

export function createSshAddRun(deps: SshAddDeps): SshAddRun {
  const { port } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const probe = deps.probe ?? probeMachine;
  const install = deps.install ?? installMawsd;
  const listeners = new Set<(status: SshAddStatus) => void>();
  let current: Run | null = null;
  let runs = 0;
  let prompts = 0;
  let closed = false;
  /** Every teardown not yet finished: quit joins them all. */
  const teardowns = new Set<Promise<void>>();
  const log = (run: Run, line: string) => deps.log(scrub(run, `ssh-add: run ${run.id} (${run.purpose} ${run.host}): ${line}`));

  // ---- the status ----

  const marks = (run: Run): NonNullable<SshAddStatus>['steps'] => stepMarks(run.steps, run.step, run.failure?.step ?? null);

  function snapshot(run: Run | null): SshAddStatus {
    if (run === null) return null;
    const ask = run.asks[0];
    return {
      run: run.id,
      purpose: run.purpose,
      host: run.host,
      target: run.purpose === 'update' ? { machine: run.link!.ref as MachineRef } : run.target.kind === 'alias' ? { alias: run.target.alias } : { typed: run.host },
      step: run.step,
      steps: marks(run),
      prompt: ask === undefined ? null : ({ ...ask.prompt, id: ask.id } as SshPromptShown),
      ready: run.ready,
      progress: run.progress,
      keys: run.keys,
      approval: run.approval,
      outcome: run.outcome,
      failure: run.failure,
    };
  }

  /** Every change of a run goes out from here, the whole status. */
  function publish(): void {
    const status = snapshot(current);
    for (const listener of [...listeners]) {
      try {
        listener(status);
      } catch (error) {
        deps.log(`ssh-add: a listener failed: ${(error as Error).message}`);
      }
    }
  }

  /** `run` is still the current one, at `step`, and nothing is finishing it. */
  const at = (run: Run, ...step: Array<Run['step']>): boolean => current === run && !run.finishing && step.includes(run.step);
  const ended = (run: Run) => run.step === 'failed' || run.step === 'done';

  function move(run: Run, step: Run['step'], patch: Partial<Run> = {}): void {
    Object.assign(run, patch, { step });
    if (step !== 'failed' && step !== 'done') log(run, step);
    publish();
  }

  // ---- the ends ----

  /**
   * Closes the master and removes the run's directory, whether the opening finished or is still under way (an aborted
   * opening rejects once it has torn itself down); ends every question still open. Once per run, and joined by quit.
   */
  function release(run: Run): Promise<void> {
    if (run.released !== null) return run.released;
    run.abort.abort();
    for (const ask of run.asks.splice(0)) ask.resolve(null);
    const held = run.session;
    run.session = null;
    const released = (async () => {
      const session = held ?? (await run.opening?.catch(() => null)) ?? null;
      await session?.close().catch((error: unknown) => log(run, `closing the connection failed: ${(error as Error).message}`));
      // A15: with the connection gone nothing more comes back from the machine to scrub, so the answers go now
      run.answers.clear();
    })();
    run.released = released;
    teardowns.add(released);
    void released.finally(() => teardowns.delete(released));
    return released;
  }

  function fail(run: Run, reason: string, step: StepId, options: { values?: Record<string, string>; technical?: string; left?: Left; canEnd?: string[] } = {}): void {
    cancelUnwritten(run);
    refreshUpdateLink(run);
    const values = Object.fromEntries(Object.entries({ ...(run.name === null ? {} : { name: run.name }), ...options.values }).map(([key, value]) => [key, scrub(run, value)]));
    // a lookup that did not finish showed no install note (A21); a failed run's details still say it wasn't known
    const unknownClaude = run.facts?.claude === null ? "\ncouldn’t tell whether Claude Code is installed: the login shell's lookup did not finish within 10 s" : '';
    run.failure = { reason, step, values, technical: scrub(run, technicalOf(reason, step, options.technical) + unknownClaude), left: options.left ?? null, canEnd: options.canEnd ?? [] };
    run.progress = null;
    log(run, `failed: ${reason}${options.left ? ` (left ${options.left})` : ''}`);
    run.facts = null; // A15: what the machine reported may carry what it reflected; the published status is all that stays
    move(run, 'failed');
    void release(run);
  }

  /**
   * Acceptance 14: every failure has Technical details. Where its step printed nothing it may show (a cancelled question,
   * a refused host key, a stopped install, a refusal at the check), a line of its own fields: the reason and the step,
   * never a secret or a server's text.
   */
  function technicalOf(reason: string, step: StepId, printed: string | undefined): string {
    return printed !== undefined && printed.trim() !== '' ? printed : `${reason} · ${step}`;
  }

  function done(run: Run, outcome: Outcome, steps?: StepId[]): void {
    log(run, `done: ${outcome.kind}`);
    run.progress = null;
    if (steps !== undefined) run.steps = steps;
    run.facts = null; // A15, as at `fail`
    move(run, 'done', { outcome });
    void release(run);
  }

  /** Before the code was written, the run's own mint or generation is cancelled however the run ends (scoped, A36). */
  function cancelUnwritten(run: Run): void {
    const e = run.enroll;
    if (e === null || e.written || e.cancelled) return;
    e.cancelled = true;
    port.cancelRun({ generation: e.generation }, run.asker);
  }

  /** An update whose check established the machine (its ref) refreshes its link however it ends (A32), once. */
  function refreshUpdateLink(run: Run): void {
    if (run.purpose !== 'update' || !run.verified || run.linked || run.facts === null) return;
    record(run, linkOf(run, run.facts, run.link!.ref, standing(run.facts, run.link!.ref)));
  }

  /** The run is dropped (§11): nothing on the sheet, nothing left running. */
  async function drop(run: Run, why: string): Promise<void> {
    if (current !== run) return;
    log(run, `dropped: ${why}`);
    current = null;
    run.finishing = true;
    cancelUnwritten(run);
    refreshUpdateLink(run);
    run.facts = null;
    publish();
    await release(run);
  }

  // ---- the questions ----

  /**
   * A15: `text` with every answer given on the run taken out, as typed and as JSON escapes it (a quote or a backslash in
   * it), the longest first, so one inside another leaves no half of it.
   */
  function scrub(run: Run, text: string): string {
    const forms = [...run.answers].flatMap((answer) => [answer, JSON.stringify(answer).slice(1, -1)]);
    let out = text;
    for (const form of [...new Set(forms)].sort((a, b) => b.length - a.length)) out = out.split(form).join('[an answer]');
    return out;
  }

  /**
   * The scrub the probe and the install apply to a diagnostic copy of what the machine printed, whole, before they clip it
   * (their last 4000 characters), so no clip can cut an answer in two. They read the bytes themselves unscrubbed: an
   * answer can be part of a real path.
   */
  const redactor = (run: Run) => (text: string) => scrub(run, text);

  const ask = (run: Run): SshAsk => (prompt, withdrawn) =>
    new Promise<string | null>((resolve) => {
      const entry: Ask = { id: ++prompts, prompt, resolve };
      const settle = (answer: string | null) => {
        const i = run.asks.indexOf(entry);
        if (i < 0) return;
        run.asks.splice(i, 1);
        resolve(answer);
        if (current === run) publish();
      };
      entry.resolve = settle;
      if (withdrawn.aborted || current !== run) return resolve(null);
      withdrawn.addEventListener('abort', () => settle(null), { once: true });
      run.asks.push(entry);
      if (run.asks.length === 1) publish();
    });

  // ---- the steps ----

  function targetOfInput(input: SshAddStartInput, link: LinkRecord | null): { target: SshTarget; host: string } {
    const host: LinkHost = input.purpose === 'update' ? link!.host : input.target;
    if ('alias' in host) {
      // A7: never an option, and no whitespace or control character in a name ssh is handed
      // eslint-disable-next-line no-control-regex
      if (!/^[^\s-][^\s]*$/.test(host.alias) || /[\0-\x1f\x7f]/.test(host.alias)) throw new TargetRefused(`${JSON.stringify(host.alias)} is not a host`);
      return { target: { kind: 'alias', alias: host.alias }, host: host.alias };
    }
    const typed = parseTypedTarget(host.typed);
    if (typed === null) throw new TargetRefused('Type a host as user@host or user@host:port.');
    return { target: { kind: 'typed', ...typed }, host: host.typed.trim() };
  }

  async function connect(run: Run): Promise<boolean> {
    try {
      run.opening = deps.open(run.target, ask(run), run.abort.signal);
      const session = await run.opening;
      run.opening = null;
      // a run released while it connected: its teardown closes what the opening gave
      if (run.released !== null || current !== run || run.finishing) {
        await release(run);
        return false;
      }
      run.session = session;
      session.onLost((failure) => lost(run, failure.reason));
      return true;
    } catch (error) {
      run.opening = null;
      if (!at(run, 'connecting')) return false;
      const failure = failureOf(error);
      fail(run, failure.reason, 'connecting', { technical: failure.technical, values: failure.reason === 'host-key-refused' && run.refusedOrigin !== null ? { origin: run.refusedOrigin } : hostKeyValues(failure.reason, failure.technical) });
      return false;
    }
  }

  /**
   * A changed key's entry as ssh checked it, for the command that removes it: the identity from ssh's "Host key for
   * <host> has changed" (`[host]:port` off port 22, the HostName an alias leads to) and the file from its "Offending … key
   * in <file>:<line>", which may be one the config names. Both or neither: where ssh's text does not name both (it was cut
   * to the matched words once an answer was given, A15), nothing is guessed, and the sheet shows no command.
   */
  const hostKeyValues = (reason: string, technical: string): Record<string, string> => {
    if (reason !== 'host-key-changed') return {};
    const hostname = /^Host key for (\S+) has changed and you have requested strict checking/m.exec(technical)?.[1];
    const file = /^Offending .*\bkey in (.+):\d+\s*$/m.exec(technical)?.[1];
    return hostname === undefined || file === undefined ? {} : { hostname, file };
  };

  /** The connection ended under the run (§11): before the approval it fails the run; during it, the approval goes on. */
  function lost(run: Run, reason: string): void {
    if (current !== run || run.finishing || ended(run) || run.step === 'approving' || run.step === 'connecting') return;
    log(run, `the connection closed: ${reason}`);
    if (run.enroll?.written === true) return void stopAfterCode(run, { reason: 'connection-lost', step: 'enrolling', technical: 'the connection to the machine closed' });
    const step: StepId = run.step === 'ready' ? (run.ready?.installs ? 'installing' : 'enrolling') : (run.step as StepId);
    fail(run, 'connection-lost', step, { technical: 'the connection to the machine closed' });
  }

  async function check(run: Run): Promise<void> {
    const session = run.session!;
    let facts: MachineFacts;
    try {
      facts = await probe(session, redactor(run));
    } catch (error) {
      if (!at(run, 'checking')) return;
      const failure = failureOf(error);
      return fail(run, failure.reason, 'checking', { technical: failure.technical, values: failure.values });
    }
    if (!at(run, 'checking')) return;
    run.facts = facts;
    const target = targetOf(facts);
    if (target === null) return fail(run, 'unsupported', 'checking', { values: { os: facts.os, arch: facts.arch }, technical: [facts.userland32, facts.diagnostic].filter(Boolean).join('\n') });
    run.platform = target.platform;
    run.arch = target.arch;
    if (run.purpose === 'update') return checkUpdate(run, facts);

    // An add: A19 first, from identities alone, so a machine already enrolled fetches no pack and meets no pack's floor
    const decided = await decide(run, facts);
    if (!at(run, 'checking')) return;
    if (decided.kind === 'refused') return fail(run, decided.reason, 'checking', { values: decided.values, canEnd: decided.canEnd });
    if (decided.kind === 'already') return already(run, facts, decided.name);
    // then what installs, the pack's floor when something does, and A18 and A20
    const order = orderBuilds(deps.app, facts.installed);
    const running = facts.status?.running === true;
    // a release current under a daemon that runs another build (an interrupted flip) is installed again, which restarts it
    const installs = target.platform === 'linux' && !(running && (order === 'same' ? runsThisBuild(facts) : order === 'newer' || order === 'incomparable' || order === 'unknown'));
    if (installs) {
      try {
        const manifest = await deps.packs.manifest({ signal: run.abort.signal });
        if (!at(run, 'checking')) return;
        run.pack = manifest.packs[`linux-${target.arch}`];
      } catch (error) {
        if (!at(run, 'checking')) return;
        const failure = failureOf(error);
        return fail(run, failure.reason, 'checking', { technical: failure.technical, values: failure.values });
      }
    }
    // not known is not "not installed": no install note is shown for it, and the log says why it is not known
    if (facts.claude === null) log(run, "the login shell's Claude Code lookup did not finish: whether Claude Code is installed is not known");
    const refused = refuseMachine(facts, installs ? run.pack : null);
    if (refused !== null) return fail(run, refused.reason, 'checking', { values: refused.values, technical: [refused.technical, facts.diagnostic].filter(Boolean).join('\n') });
    // keys not read decide nothing: the read after the install does, and with nothing to install there is none
    if (decided.kind === 'deferred' && !installs) return fail(run, 'enroll', 'checking', { technical: "the machine's keys could not be read" });
    const head = await port.head();
    if (!at(run, 'checking')) return;
    const bound = facts.ref === null ? null : (head?.boundName(facts.ref) ?? null);
    if (!installs) run.steps = run.steps.filter((id) => id !== 'installing');
    move(run, 'ready', { ready: { platform: target.platform, installs, name: bound ?? prefillName(run.target), nameLocked: bound !== null, claude: facts.claude !== false } });
  }

  /** A19's table (table.ts) on the verified head, read again before the fifth row, which then looks at the signer's slot. */
  async function decide(run: Run, facts: MachineFacts): Promise<Decision> {
    const head = await port.head();
    if (head === null) return { kind: 'refused', reason: 'start-refused', values: { reason: 'not-root' } };
    const first = decideA19(head, facts, { reread: false });
    if (first !== 'reread' && first !== 'fifth') return first;
    // every row that rests on the head not listing a known ref reads it again first
    await port.reread();
    const again = await port.head();
    if (again === null) return { kind: 'refused', reason: 'start-refused', values: { reason: 'not-root' } };
    const second = decideA19(again, facts, { reread: true });
    if (second !== 'reread' && second !== 'fifth') return second;
    // the fifth row: enrolled in this org, and the head, read again, does not list its ref
    const keys = facts.keys!;
    const named = { name: keys.name ?? '' };
    // classified whatever the slot holds now: an adoption that cleared it since the read above lists the key on the head
    if (keys.keyId !== null) {
      const classified = await port.classify(keys.ref, keys.keyId);
      if (classified.kind === 'listed') return { kind: 'already', name: (await port.head())?.lists(keys.ref)?.name ?? keys.name ?? '' };
      if (classified.kind !== 'none') return { kind: 'refused', reason: 'sign-pending', values: named };
    }
    if (keys.enrollment === 'org-listed') return { kind: 'refused', reason: 'listed-there', values: named };
    return leftBehind(run, keys.ref, named);
  }

  /**
   * RW11 H3: the machine says that the hub has its key, and nobody approved it: an enrollment broken off. Ended at the hub on
   * the person's press, this Mac's or another's (its signed state, if one still waits, is then refused), and the machine is
   * enrolled as new; without the press the card offers it. An older hub ends none, and the card says so.
   */
  async function leftBehind(run: Run, ref: string, named: Record<string, string>): Promise<Decision> {
    const open = await port.attemptsOf(ref);
    if (open === null) return { kind: 'refused', reason: 'left-enrolled', values: named };
    // what the person was shown and said to end, and nothing that came since
    if (!open.every((a) => run.end.has(a.id))) return { kind: 'refused', reason: 'left-enrolled', values: { ...named, ...(open.every((a) => a.mine) ? { mine: 'yes' } : {}) }, canEnd: open.map((a) => a.id) };
    for (const attempt of open) {
      run.end.delete(attempt.id);
      const ended = await port.endAttempt(attempt.id);
      if (!ended.ok) return { kind: 'refused', reason: 'left-enrolled', values: named };
      if (ended.state === 'listed') return { kind: 'refused', reason: 'listed-there', values: named };
      log(run, `ended the enrollment as ${attempt.name} left there`);
    }
    run.again = true;
    return { kind: 'new' };
  }

  function linkOf(run: Run, facts: MachineFacts, ref: string, mawsd: LinkRecord['mawsd']): LinkRecord | null {
    if (run.platform === null || run.arch === null) return null;
    const host: LinkHost = run.target.kind === 'alias' ? { alias: run.target.alias } : { typed: run.host };
    return { ref, host, platform: run.platform, arch: run.arch, mawsd: run.platform === 'darwin' ? null : mawsd };
  }

  /**
   * How the machine's mawsd stood to this build. A record that hides the mark names its build by the full commit when the
   * release identity read; only when it did not, by the commit seen running: the one read over this connection first
   * (`status`), else the RL2 handshake's, which may be stale (Acceptance 12).
   */
  function standing(facts: MachineFacts, ref: string): LinkRecord['mawsd'] {
    const order = orderBuilds(deps.app, facts.installed);
    if (order === 'absent') return null;
    const sha = facts.installed.state === 'identified' ? facts.installed.identity.sha : null;
    const against = deps.app?.sha ?? '';
    if (sha !== null || (order !== 'newer' && order !== 'incomparable' && order !== 'unknown')) return { sha, stands: order, against };
    return { sha, stands: order, against, build: runningCommit(facts) ?? buildCommit(deps.observedBuild?.(ref) ?? undefined) };
  }

  /** The machine's mawsd runs this very build: the commit its status names over this connection is this build's. */
  const runsThisBuild = (facts: MachineFacts): boolean => {
    const commit = runningCommit(facts);
    return facts.status?.running === true && commit !== null && deps.app !== null && deps.app.sha.startsWith(commit);
  };

  /** The commit the machine's mawsd reports running, read over this connection; null when it reads none. */
  const runningCommit = (facts: MachineFacts): string | null => {
    const commit = facts.status?.commit ?? null;
    return commit !== null && /^[0-9a-f]{7,40}$/.test(commit) ? commit : null;
  };

  function record(run: Run, link: LinkRecord | null): void {
    if (link === null) return;
    run.linked = true;
    try {
      deps.links.record(link);
    } catch (error) {
      log(run, `the link was not written: ${(error as Error).message}`);
    }
  }

  /** The machine is enrolled with the key the head lists: its link recorded, the steps that ran kept. */
  function already(run: Run, facts: MachineFacts, name: string): void {
    const ref = facts.keys?.ref ?? facts.ref;
    if (ref !== null) record(run, linkOf(run, facts, ref, standing(facts, ref)));
    done(run, { kind: 'already', ref: ref as MachineRef, name }, ranSteps(run)); // it is listed by its ref, so it said one
  }

  /** The steps the run went through, up to the one it is at, then Done. */
  const ranSteps = (run: Run): StepId[] => [...run.steps.slice(0, run.steps.indexOf(run.step as StepId) + 1), 'done'];

  async function checkUpdate(run: Run, facts: MachineFacts): Promise<void> {
    const link = run.link!;
    const ref = facts.ref;
    const head = await port.head();
    if (!at(run, 'checking')) return;
    const name = head?.lists(link.ref)?.name ?? hostText(link.host);
    if (ref !== link.ref) return fail(run, 'other-machine', 'checking', { values: { name } });
    run.verified = true; // the address leads to the linked machine: its link is refreshed however the update ends
    const order = orderBuilds(deps.app, facts.installed);
    // up to date when the daemon runs this build, not merely when `current` names it: an interrupted flip leaves the
    // release current under the daemon before it, and the install's `same` then restarts the unit onto it
    if (order === 'same' && runsThisBuild(facts)) {
      record(run, linkOf(run, facts, ref, standing(facts, ref)));
      return done(run, { kind: 'current' }, ranSteps(run));
    }
    if (order === 'newer' || order === 'incomparable' || order === 'unknown') return fail(run, order === 'unknown' ? 'unknown-release' : order, 'checking', { values: { name } });
    try {
      const manifest = await deps.packs.manifest({ signal: run.abort.signal });
      if (!at(run, 'checking')) return;
      run.pack = manifest.packs[`linux-${run.arch!}`];
    } catch (error) {
      if (!at(run, 'checking')) return;
      const failure = failureOf(error);
      return fail(run, failure.reason, 'checking', { technical: failure.technical, values: failure.values });
    }
    const refused = run.platform === 'darwin' ? { reason: 'unsupported', values: { os: facts.os, arch: facts.arch }, technical: '' } : refuseMachine(facts, run.pack);
    if (refused !== null) return fail(run, refused.reason, 'checking', { values: refused.values, technical: refused.technical });
    move(run, 'installing');
    await installing(run);
  }

  async function installing(run: Run): Promise<void> {
    const session = run.session!;
    const facts = run.facts!;
    const progress = (p: InstallProgress) => {
      if (!at(run, 'installing')) return;
      run.progress = p;
      publish();
    };
    let outcome: InstallOutcome;
    try {
      const fetched = await deps.packs.fetch(run.arch!, progress, { signal: run.abort.signal });
      if (!at(run, 'installing')) return;
      outcome = await install(session, facts, fetched, progress, { redact: redactor(run) });
    } catch (error) {
      if (!at(run, 'installing')) return;
      const failure = failureOf(error);
      const refusedNewer = failure.reason === 'newer' || failure.reason === 'incomparable' || failure.reason === 'unknown-release';
      if (run.purpose === 'update') {
        // the machine's lock refused over a build the check did not see: its identity read again, so the link records
        // that very build; an identity that does not read leaves the check's, which hides nothing
        if (refusedNewer) await reidentify(run, failure.reason);
        if (!at(run, 'installing')) return;
        return fail(run, failure.reason, 'installing', { values: failure.values, technical: failure.technical });
      }
      // §11: an add whose mawsd runs enrolls with what is installed when the install will not replace it
      if (refusedNewer && facts.status?.running === true) {
        run.progress = null;
        return afterInstall(run);
      }
      return fail(run, failure.reason, 'installing', { values: failure.values, technical: failure.technical });
    }
    if (!at(run, 'installing')) return;
    log(run, `installed: ${outcome.change}${outcome.leftover === null ? '' : `; the upload directory ${outcome.leftover} was left`}`);
    run.progress = null;
    if (run.purpose === 'update') {
      record(run, linkOf(run, facts, run.link!.ref, deps.app === null ? null : { sha: deps.app.sha, stands: 'same', against: deps.app.sha }));
      return done(run, { kind: 'updated' });
    }
    await afterInstall(run);
  }

  /**
   * The machine's facts read again after the lock refused the install, kept as evidence when they are the linked
   * machine's: an identified release; or, for `unknown-release`, an identity that does not read beside a running commit
   * that does, recorded as `unknown` against that commit. Otherwise the check's identity stands, which hides nothing.
   */
  async function reidentify(run: Run, reason: string): Promise<void> {
    try {
      const again = await probe(run.session!, redactor(run));
      if (!at(run, 'installing') || again.ref !== run.link?.ref) return;
      if (again.installed.state === 'identified') run.facts = again;
      else if (reason === 'unknown-release' && again.installed.state === 'unknown' && runningCommit(again) !== null) run.facts = again;
    } catch {
      // the check's identity stands
    }
  }

  /** A19 read again after the install, since a mawsd that was not running could not answer before. */
  async function afterInstall(run: Run): Promise<void> {
    let facts: MachineFacts;
    try {
      facts = await probe(run.session!, redactor(run));
    } catch (error) {
      if (!at(run, 'installing')) return;
      const failure = failureOf(error);
      return fail(run, failure.reason, 'installing', { technical: failure.technical, values: failure.values });
    }
    if (!at(run, 'installing')) return;
    run.facts = facts;
    const decided = await decide(run, facts);
    if (!at(run, 'installing')) return;
    if (decided.kind === 'refused') return fail(run, decided.reason, 'installing', { values: decided.values, canEnd: decided.canEnd });
    if (decided.kind === 'already') return already(run, facts, decided.name);
    if (decided.kind === 'deferred') return fail(run, 'enroll', 'enrolling', { technical: "the machine's keys could not be read after the install" });
    move(run, 'enrolling');
    await enroll(run);
  }

  // ---- enrolling ----

  async function enroll(run: Run): Promise<void> {
    const name = run.name!;
    // §11: both questions asked again before the code is minted, since minutes may have passed
    const refused = port.mayEnroll() ?? port.checkName({ name, ...refOf(run) });
    if (refused !== null) return fail(run, 'start-refused', 'enrolling', { values: { reason: refused.reason, ...(refused.suggest === undefined ? {} : { suggest: refused.suggest }) } });
    if (port.signPending()) return fail(run, 'sign-pending', 'enrolling');
    const e: Enrolling = { generation: null, written: false, cancelled: false, redeemed: false, candidate: null, matched: false, unproven: 0, approving: null };
    run.enroll = e;
    const written = await mintAndWrite(run, e, name);
    if (written === null || !at(run, 'enrolling')) return;
    const { reading, writtenAt } = written;
    log(run, `mawsd enroll answered: ${reading.kind}${reading.kind === 'refused' ? ` ${reading.reason}` : ''}`);
    if (reading.kind === 'refused') return stopAfterCode(run, { reason: reading.reason, step: 'enrolling', technical: enrollTechnical(reading), values: reading.reason === 'hub-unreachable' ? { hub: (await port.head())?.hub ?? '' } : {} });
    if (reading.kind === 'unknown') {
      // A28: the machine's own account is the proof the work finished
      const deadline = writtenAt + RECONCILE_MS;
      for (;;) {
        let keys: KeysReading | null;
        try {
          keys = await readKeys(run, Math.min(KEYS_MS, Math.max(1, deadline - now())));
        } catch {
          if (at(run, 'enrolling')) await stopAfterCode(run, { reason: 'connection-lost', step: 'enrolling', technical: 'the connection to the machine closed' });
          return;
        }
        if (!at(run, 'enrolling')) return;
        if (keys !== null && keys.enrollment !== 'none' && keys.keyId !== null) break;
        if (now() + RECONCILE_EVERY_MS >= deadline) return stopAfterCode(run, { reason: 'enroll', step: 'enrolling', technical: `${enrollTechnical(reading)} · no enrollment showed within ${RECONCILE_MS / 1000} s` });
        await sleep(RECONCILE_EVERY_MS);
        if (!at(run, 'enrolling')) return;
      }
    }
    await compare(run, now());
  }

  /**
   * The code minted and written to one channel's stdin (A28), and the command's answer reduced at the channel: only the
   * reduction leaves this function, so neither the code nor anything the machine printed is in scope after it. Null when
   * the run went on without it (refused, ended, or stopped by a failure it handled).
   */
  async function mintAndWrite(run: Run, e: Enrolling, name: string): Promise<{ reading: EnrollReading; writtenAt: number } | null> {
    // RW11 H3: an enrollment that holds this computer, under whatever name, refuses its machine the code made next
    for (const held of (await othersOf(run)) ?? []) {
      if (!at(run, 'enrolling')) return null;
      if (!run.end.delete(held.id) || !(await port.endAttempt(held.id)).ok) {
        if (at(run, 'enrolling')) fail(run, 'start-refused', 'enrolling', { values: { reason: 'held', as: held.name, ...whose(held.email, held.mine) }, canEnd: [held.id] });
        return null;
      }
    }
    if (!at(run, 'enrolling')) return null;
    let started = await port.start({ name, ...refOf(run) }, run.asker);
    // RW11 H3: another enrollment holds the name, and it is the one the person was shown and said to end
    if (!started.ok && started.underWay !== undefined && run.end.delete(started.underWay.id) && at(run, 'enrolling') && (await port.endAttempt(started.underWay.id)).ok && at(run, 'enrolling')) {
      started = await port.start({ name, ...refOf(run) }, run.asker);
    }
    if (!started.ok) {
      if (at(run, 'enrolling')) fail(run, 'start-refused', 'enrolling', { values: { reason: started.reason, ...(started.underWay === undefined ? {} : whose(started.underWay.by, started.underWay.mine)) }, canEnd: started.underWay === undefined ? [] : [started.underWay.id] });
      return null;
    }
    e.generation = started.generation;
    if (!at(run, 'enrolling')) {
      // the run ended while the code was minted: its generation goes with it
      e.cancelled = true;
      port.cancelRun({ generation: started.generation }, run.asker);
      return null;
    }
    e.written = true;
    // A28's 200 s run from here: the channel that carries the code is invoked now
    const writtenAt = now();
    try {
      const ran = await run.session!.run(remoteCommand({ program: wrapperOf(run), args: ['enroll', '--name', name, ...(run.again ? ['--replace'] : []), '--json'] }), { stdin: `${started.code}\n`, timeoutMs: ENROLL_COMMAND_MS });
      return { reading: readEnroll(ran), writtenAt };
    } catch (error) {
      if (error instanceof SshTimeout) return { reading: { kind: 'unknown', exit: -1 }, writtenAt };
      if (at(run, 'enrolling')) await stopAfterCode(run, { reason: 'connection-lost', step: 'enrolling', technical: 'the connection to the machine closed' });
      return null;
    }
  }

  /** Whose an enrollment in the way is, for the card: ending another person's is not to be a Return pressed out of habit. */
  const whose = (by: string | null, mine: boolean): Record<string, string> => ({ ...(by === null ? {} : { by }), ...(mine ? { mine: 'yes' } : {}) });
  /** The enrollments under way under the machine's ref; none where it has said no ref, or the hub can't be asked. */
  const othersOf = async (run: Run) => {
    const { ref } = refOf(run);
    return ref === undefined ? null : port.attemptsOf(ref);
  };

  /** The machine's ref where it has said one; a computer that never ran MAWS has none yet, and is no other machine (RW11 H3). */
  const refOf = (run: Run): { ref?: string } => {
    const ref = run.facts?.keys?.ref ?? run.facts?.ref ?? null;
    return ref === null ? {} : { ref };
  };

  const wrapperOf = (run: Run): string => run.facts!.wrapper ?? `${run.facts!.profile}/mawsd/bin/mawsd`;

  /**
   * `keys --json` after the code was written, as this enrollment has it; null for no answer. An enrollment it shows is evidence
   * of the redemption alone. Beside one that was left there (RW11 H3), this one is the key that waits; without such a key,
   * what is shown is still the one left there, which an older MAWS replaces instead: a key other than the one read before.
   */
  async function readKeys(run: Run, timeoutMs: number): Promise<KeysReading | null> {
    try {
      let keys = readKeysReduced(await run.session!.run(remoteCommand({ program: wrapperOf(run), args: ['keys', '--json'] }), { timeoutMs }));
      if (keys !== null && keys.attempt !== null) keys = { ...keys, ...keys.attempt, enrollment: 'hub-confirmed' };
      else if (keys !== null && run.again && keys.keyId !== null && keys.keyId === run.facts?.keys?.keyId) keys = { ...keys, enrollment: 'none', keyId: null };
      if (keys !== null && keys.enrollment !== 'none' && run.enroll !== null) run.enroll.redeemed = true;
      return keys;
    } catch (error) {
      if (error instanceof SshTimeout) return null;
      throw error;
    }
  }

  /** A29: the candidate the hub shows, compared with the machine's own keys over this connection. */
  async function compare(run: Run, answered: number): Promise<void> {
    const e = run.enroll!;
    for (;;) {
      const status = port.status();
      if (status === null || status.generation !== e.generation) return stopAfterCode(run, { reason: 'enroll', step: 'enrolling', technical: 'the enrollment ended before the hub showed the key' });
      if (status.problem !== null) return stopAfterCode(run, { reason: 'enroll-problem', step: 'enrolling', values: { reason: status.problem } });
      if (status.candidate !== null) {
        e.candidate = status.candidate;
        break;
      }
      if (now() >= answered + CANDIDATE_MS) return stopAfterCode(run, { reason: 'no-key', step: 'enrolling', technical: `the hub showed no key within ${CANDIDATE_MS / 1000} s` });
      await sleep(POLL_MS);
      if (!at(run, 'enrolling')) return;
    }
    let keys: KeysReading | null;
    try {
      keys = await readKeys(run, KEYS_MS);
    } catch {
      if (at(run, 'enrolling')) await stopAfterCode(run, { reason: 'connection-lost', step: 'enrolling', technical: 'the connection to the machine closed' });
      return;
    }
    if (!at(run, 'enrolling')) return;
    const c = e.candidate!;
    // no key read (a timeout, no object, none named) compares nothing: the hub's key was not matched, nor shown to differ
    if (keys === null || keys.keyId === null) {
      log(run, "the machine's keys were not read: nothing is signed");
      return stopAfterCode(run, { reason: 'no-key', step: 'enrolling', technical: "the machine's keys --json named no key" });
    }
    const same = keys.name !== null && machineNameKey(keys.name) === machineNameKey(c.name) && keys.ref === c.ref && keys.keyId === c.keyId;
    if (!same) {
      log(run, "the machine's keys do not match the candidate: nothing is signed");
      return stopAfterCode(run, { reason: 'keys-mismatch', step: 'enrolling' });
    }
    port.matched(e.generation!, c.digest);
    e.matched = true;
    move(run, 'approving', { keys: { name: c.name, ref: c.ref, keyId: c.keyId }, approval: 'open' });
    await approving(run);
  }

  // ---- approving ----

  /** One ask of the signer. An answer proves it stopped before its slot only with `kept: false`; a throw proves nothing. */
  async function approving(run: Run): Promise<void> {
    const e = run.enroll!;
    e.unproven++;
    const asked = port.approve({ generation: e.generation!, digest: e.candidate!.digest });
    e.approving = asked;
    let result: SignResult | null;
    try {
      result = await asked;
    } catch (error) {
      log(run, `the approval failed: ${(error as Error).message}`);
      result = null;
    }
    if (result !== null && !result.ok && result.kept === false) e.unproven--;
    if (e.approving === asked) e.approving = null;
    if (current !== run || ended(run) || run.finishing) return;
    if (result !== null && result.ok) {
      // the success is the run's one completion: a Cancel or a lost connection from here finds it finishing
      run.finishing = true;
      return added(run, result.version);
    }
    const live = port.status();
    if (result !== null && result.reason === 'cancelled' && live !== null && live.generation === e.generation && live.problem === null) {
      // the confirmation or Touch ID cancelled: the step stays, and Approve… opens the same confirmation again
      log(run, 'the approval was cancelled; Approve… is offered');
      run.approval = 'cancelled';
      return publish();
    }
    await stopAfterCode(run, { reason: 'sign-refused', step: 'approving', values: { reason: result === null ? 'invalid' : result.reason } });
  }

  async function added(run: Run, version: number): Promise<void> {
    const synced = await sync(run);
    if (current !== run || ended(run)) return;
    const facts = run.facts!;
    const c = run.enroll!.candidate!;
    record(run, linkOf(run, facts, c.ref, standing(facts, c.ref)));
    done(run, { kind: 'added', ref: c.ref as MachineRef, name: c.name, version, synced, claude: facts.claude !== false });
  }

  /** A30: the machine reads the new state now; a sync that fails or cannot run does not fail the run. */
  async function sync(run: Run): Promise<boolean> {
    const session = run.session;
    if (session === null) return false;
    try {
      return readSync(await session.run(remoteCommand({ program: wrapperOf(run), args: ['endpoint', 'sync', '--json'] }), { timeoutMs: SYNC_MS }));
    } catch {
      return false;
    }
  }

  /**
   * A34: a run that stops after the code. An approval in flight is joined; then only a candidate whose keys matched (the
   * hub's, authenticated, and recorded with the enrollment) is classified against the head read again and the slot,
   * since only it can have been signed. Without one, the machine's own account tells `unknown` from redeemed and nothing
   * more: the signer was never asked. Its own generation is cancelled unless the candidate was found signed.
   */
  type Why = { reason: string; step: StepId; values?: Record<string, string>; technical?: string };
  async function stopAfterCode(run: Run, why: Why): Promise<void> {
    if (current !== run || run.finishing || ended(run)) return;
    run.finishing = true;
    await settleAfterCode(run, why);
  }

  /** The body of a stop after the code, once the run is `finishing`, which nothing then moves but this. */
  async function settleAfterCode(run: Run, why: Why): Promise<void> {
    const e = run.enroll!;
    if (e.approving !== null) await e.approving.catch(() => null); // its proof is counted by `approving`
    if (current !== run) return;
    const shown = port.status();
    const hubShown = e.candidate ?? (shown !== null && shown.generation === e.generation ? shown.candidate : null);
    const name = hubShown?.name ?? run.name ?? '';
    let left: Left;
    let outcome: Outcome | null = null;
    if (!e.matched) left = hubShown !== null || e.redeemed ? 'unsigned' : 'unknown';
    else {
      const c = e.candidate!;
      const classified = await port.classify(c.ref, c.keyId).catch(() => ({ kind: 'none' }) as const);
      if (current !== run) return;
      if (classified.kind === 'listed') outcome = { kind: 'added', ref: c.ref as MachineRef, name: c.name, version: classified.version, synced: false, claude: run.facts?.claude !== false };
      else if (classified.kind === 'pending') outcome = { kind: 'pending', name: c.name, waits: classified.waits };
      left = classified.kind === 'fork' ? 'signed-fork' : e.unproven > 0 ? 'unsure' : 'unsigned';
    }
    // RW11 H3: a hub that keeps attempts settles what is left: once it ended this one, nothing of it stands, whatever was asked
    // of the signer; and where it was listed first, the head read again says so.
    if (outcome === null && left !== 'signed-fork' && e.generation !== null) {
      const word = await port.endRun(e.generation);
      if (current !== run) return;
      if (word === 'ended') left = 'ended';
      else if (word === 'unasked' && left !== 'unsure') left = 'unended';
      else if (word === 'listed' && e.candidate !== null) {
        const { ref, keyId, name: as } = e.candidate;
        const again = await port.classify(ref, keyId).catch(() => ({ kind: 'none' }) as const);
        if (current !== run) return;
        if (again.kind === 'listed') outcome = { kind: 'added', ref: ref as MachineRef, name: as, version: again.version, synced: false, claude: run.facts?.claude !== false };
        else left = 'unsure';
      }
    }
    if (outcome?.kind === 'added') {
      outcome.synced = await sync(run);
      if (current !== run || ended(run)) return;
      record(run, linkOf(run, run.facts!, e.candidate!.ref, standing(run.facts!, e.candidate!.ref)));
      return done(run, outcome);
    }
    if (outcome !== null) return done(run, outcome);
    fail(run, why.reason, why.step, { values: { ...why.values, ...(name === '' ? {} : { name }) }, technical: why.technical ?? '', left });
  }

  // ---- the commands ----

  async function start(input: SshAddStartInput, asker: ClientId): Promise<SshAddStartResult> {
    const no = (reason: Extract<SshAddStartResult, { ok: false }>['reason'], detail: string): SshAddStartResult => ({ ok: false, reason, detail });
    if (closed) return no('busy', 'the app is closing');
    if (current !== null && !ended(current)) return no('busy', 'another machine is being added');
    let link: LinkRecord | null = null;
    if (input.purpose === 'update') {
      const head = await port.head();
      if (closed) return no('busy', 'the app is closing');
      link = listedLinks(deps.links, head).find((l) => l.ref === input.machine) ?? null;
      if (link === null || link.platform !== 'linux') return no('no-link', 'this Mac added no Linux machine by that ref over SSH');
    } else {
      // §11: whether this Mac may enroll, asked before anything connects, apart from the name
      const refused = port.mayEnroll();
      if (refused !== null) return no(refused.reason, refused.detail ?? '');
      if (port.signPending()) return no('sign-pending', 'a signed state is still waiting for the hub');
    }
    const { target, host } = targetOfInput(input, link);
    if (current !== null && !ended(current)) return no('busy', 'another machine is being added');
    const previous = current;
    const steps: StepId[] = input.purpose === 'update' ? ['connecting', 'checking', 'installing', 'done'] : ['connecting', 'checking', 'installing', 'enrolling', 'approving', 'done'];
    const run: Run = {
      id: ++runs,
      purpose: input.purpose,
      target,
      host,
      asker,
      link,
      step: 'connecting',
      steps,
      asks: [],
      refusedOrigin: null,
      answers: new Set(),
      ready: null,
      progress: null,
      keys: null,
      approval: null,
      outcome: null,
      failure: null,
      abort: new AbortController(),
      opening: null,
      session: null,
      released: null,
      facts: null,
      platform: null,
      arch: null,
      pack: null,
      name: null,
      end: new Set(input.purpose === 'add' ? input.end : []),
      again: false,
      enroll: null,
      finishing: false,
      verified: false,
      linked: false,
    };
    current = run;
    if (previous !== null) void release(previous);
    log(run, 'connecting');
    publish();
    void (async () => {
      if (!(await connect(run))) return;
      if (!at(run, 'connecting')) return;
      move(run, 'checking');
      await check(run);
    })().catch((error: unknown) => {
      if (current === run && !ended(run)) fail(run, 'connection-lost', run.step === 'ready' || run.step === 'failed' || run.step === 'done' ? 'checking' : run.step, { technical: (error as Error).message });
    });
    return { ok: true, run: run.id };
  }

  /**
   * Cancel, the sheet's close, or the sign-in ending (§11): Installing ends `install-stopped` (a started install may
   * finish on the machine, Decision Log 41, and the person is never told nothing was installed); after the code, A34's
   * classification; before it, the run is dropped.
   */
  async function stop(run: Run, why: string): Promise<void> {
    if (run.step === 'installing') return fail(run, 'install-stopped', 'installing');
    if (run.enroll?.written === true) {
      if (run.finishing) return; // already stopping: its own end is said
      run.finishing = true;
      // an approval in flight is joined, and keeps the connection for the sync after it; a step waiting on the machine is cut
      if (run.step !== 'approving') await release(run);
      return settleAfterCode(run, { reason: 'stopped', step: run.step === 'approving' ? 'approving' : 'enrolling' });
    }
    await drop(run, why);
  }

  // §11: the sign-in ending stops the run as a Cancel does
  port.onEnded(() => {
    const run = current;
    if (run === null || ended(run)) return;
    log(run, 'the sign-in ended');
    void stop(run, 'the sign-in ended');
  });

  const nameRefusal = (run: Run | null, id: number, name: string): Extract<SshNameResult, { ok: false }> | null => {
    if (run === null || run.id !== id || !at(run, 'ready')) return { ok: false, reason: 'busy', detail: 'that run is not at its name step' };
    if (run.ready!.nameLocked) {
      // the org's own binding: no refusal is shown under a locked field, and the read after the install judges a listed ref (A19)
      return machineNameKey(name) === machineNameKey(run.ready!.name) ? null : { ok: false, reason: 'shape', detail: `the org binds this machine to the name ${run.ready!.name}` };
    }
    if (run.purpose === 'update') return null;
    const refused = port.checkName({ name, ...refOf(run) });
    return refused === null ? null : { ok: false, reason: refused.reason, detail: refused.detail ?? '', ...(refused.suggest === undefined ? {} : { suggest: refused.suggest }) };
  };

  return {
    start,
    status: () => snapshot(current),
    async checkName({ run: id, name }) {
      return nameRefusal(current, id, name) ?? { ok: true };
    },
    async install({ run: id, name }) {
      const run = current;
      const refused = nameRefusal(run, id, name);
      if (refused !== null) return refused;
      const r = run!;
      r.name = name;
      if (r.ready!.installs) {
        move(r, 'installing', { progress: null });
        void installing(r).catch((error: unknown) => at(r, 'installing') && fail(r, 'install', 'installing', { technical: (error as Error).message }));
      } else {
        move(r, 'enrolling');
        void enroll(r).catch((error: unknown) => {
          if (!at(r, 'enrolling')) return;
          if (r.enroll?.written === true) void stopAfterCode(r, { reason: 'enroll', step: 'enrolling' });
          else fail(r, 'enroll', 'enrolling', { technical: (error as Error).message });
        });
      }
      return { ok: true };
    },
    answer({ run: id, prompt, answer }) {
      const run = current;
      if (run === null || run.id !== id) return;
      const asked = run.asks.find((a) => a.id === prompt);
      if (asked === undefined) return;
      if (answer === null && asked.prompt.kind === 'host-key' && asked.prompt.origin.kind === 'host') run.refusedOrigin = asked.prompt.origin.host;
      // an answer that cannot be told from ordinary words (a reply of a few characters) would take those words out of every
      // text, so only one of SCRUB_MIN characters or more is held; a password or passphrase that short is no secret
      const secret = asked.prompt.kind === 'password' || asked.prompt.kind === 'passphrase' || asked.prompt.kind === 'challenge';
      if (secret && answer !== null && answer.length >= SCRUB_MIN) run.answers.add(answer);
      asked.resolve(answer);
    },
    approve({ run: id }) {
      const run = current;
      if (run === null || run.id !== id || !at(run, 'approving') || run.approval !== 'cancelled') return;
      run.approval = 'open';
      publish();
      void approving(run);
    },
    async cancel({ run: id }) {
      const run = current;
      if (run === null || run.id !== id) return;
      if (ended(run)) {
        current = null;
        publish();
        return;
      }
      await stop(run, 'cancelled');
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async close() {
      closed = true;
      const run = current;
      if (run !== null) {
        if (run.enroll !== null && run.enroll.approving === null && !ended(run)) port.cancelRun({ generation: run.enroll.generation }, run.asker);
        current = null;
        void release(run);
      }
      // every teardown, this run's and those of runs that ended before, so no master or askpass file outlives the app
      while (teardowns.size > 0) await Promise.all([...teardowns]);
    },
  };
}
