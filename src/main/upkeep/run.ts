// The runs that keep another machine's MAWS going over SSH (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md, "Update", "A silent machine that is linked over SSH"): the look, the update, the start and the restart.
//
// - A question first. Main holds it, with the person and the machine's keys it was asked under, what the machine ran, and
//   what is asked for; `begin` names it. Each window's is its own, and all of them are taken back where the person, their
//   right or the machine's keys are others. Then the right as it is now, the device's step-up, all of it once more, the record
//   on the disk (./kept.ts), and only then SSH.
// - On the machine the ref, the key and what runs are read before anything changes, from its disk and its system; what they
//   are compared with is the org's state and the question.
// - Everything can still be stopped until the last piece is let go: a copy's last bytes, or the one script of a start or a
//   restart. Directly before it the right and the person are read again and the step is written down. From there the
//   machine decides by itself: a lost answer is `unknown`, never a failure, and nothing is asked for again.
// - One run of a machine at a time, and none that begins by itself.
// - A run is of whom it was begun by: nobody else sees, answers or stops it. Where who is here or the machine's keys are
//   others, one that can still be stopped is; one that can't goes on unseen, and its record tells its own person.
import type { MachineState } from '@shared/ipc/schema/machines';
import { UPDATE_LASTS_MS, UPDATE_ROOM_BYTES } from '@shared/daemon/confirmed';
import { onlyUnread } from '@shared/daemon/unit-profile';
import { buildNamed, sameCommit } from '@shared/machine/build';
import { namedOf } from '@shared/machine/press';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_RESTART_CAPABILITY, MACHINE_STOPS_CALL, StopsSchema } from '@shared/machine/restart';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import { UPKEEP_REFUSALS, type Begun, type Build, type Finding, type RunEnd, type UpdateAsked, type UpdateFacts, type Upkeep, type UpkeepRefusal, type UpkeepRun, type UpkeepStatus } from '@shared/machine/update';
import { DEFAULT_LABEL } from '../../mawsd/units/unit';
import type { Bound } from '../keep/binding';
import type { DepartureStore } from '../machines/departures';
import type { RemoteLink } from '../machines/remote/link';
import type { OrgSession } from '../org/session';
import type { SshAsk, SshSession, SshTarget } from '../ssh';
import { remoteCommand } from '../ssh-add/commands';
import { readAnswer, sendAndInstall, type InstallAnswer } from '../ssh-add/install';
import { hostText, type LinkRecord, type Links } from '../ssh-add/links';
import type { PackSource } from '../ssh-add/packs';
import { orderBuilds, refuseMachine, targetOf } from '../ssh-add/probe';
import { createTalk, failureOf, hostKeyValues, targetOfHost, type Talk } from '../ssh-add/talk';
import { createKeptUpkeep, UPDATE_MARGIN_MS, type Heard, type KeptUpkeep, type OpenRecord } from './kept';
import { lookAt, sshFound } from './look';
import { isOlder, offerOf, wayOf, type AppBuild } from './offers';
import { barredBy, confirmed, keysOf, mayPress } from './right';
import { ACT_MS, buildOfRelease, readActed, readThere, releaseThere, serviceScript, type MachineThere } from './service';

const STOPS_MS = 15_000;
/** The installer of the release that lies there, once the word comes; without it nothing begins. */
const LYING_SH = [
  'unset MAWS_USER_DATA MAWS_MAWSD_LABEL',
  'since=',
  '[ ! -r /proc/uptime ] || read -r since rest </proc/uptime',
  'read -r word && [ "$word" = go ] || exit 90',
  '[ -z "$since" ] || set -- "$@" --since "${since%%.*}"',
  'exec "$@" </dev/null',
].join('; ');

export interface UpkeepDeps {
  /** The record's file. */
  file: string;
  app: AppBuild;
  states(): readonly MachineState[];
  onStates(listener: () => void): () => void;
  session: Pick<OrgSession, 'current'>;
  bound(machine: MachineRef): Bound;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  onBound(listener: () => void): () => void;
  /** The start its mawsd said last, and whether that is its word on the channel there is now (../machines/said.ts). */
  start(machine: MachineRef): { start: string; live: boolean } | null;
  remote(machine: MachineRef): Pick<RemoteLink, 'call' | 'peerCapabilities'> | null;
  links: Links;
  packs: PackSource;
  open(target: SshTarget, ask: SshAsk, signal: AbortSignal): Promise<SshSession>;
  /** What `of` answers is another. */
  changed(): void;
  /** What `status` answers is another. */
  told(status: UpkeepStatus): void;
  /** The question is held no longer, for no reason of the window's that shows it. */
  withdrawn(question: string): void;
  now(): number;
  sleep?: (ms: number) => Promise<void>;
  log(line: string): void;
}
export interface UpkeepRuns {
  status(): UpkeepStatus;
  /** What became of what was asked of the machine; undefined: nothing to tell. */
  of(machine: MachineRef): Upkeep | undefined;
  ask(machine: MachineRef, chats?: readonly string[]): Promise<UpdateAsked>;
  look(machine: MachineRef): Promise<Begun>;
  begin(machine: MachineRef, question: string): Promise<Begun>;
  answer(input: { run: number; prompt: number; answer: string | null }): void;
  cancel(run: number): boolean;
  dismiss(machine: MachineRef): void;
  /** The record's (./kept.ts). */
  readonly departures: DepartureStore;
  /** Every run ends, and its SSH with it. */
  close(): Promise<void>;
}

/** `there`: an update whose line is run at the machine. `ran`: the exact release a look read there; undefined: the machine named its build itself, in `from`. */
type Question = { machine: MachineRef; under: string } & ({ act: 'update'; from: Build | null; ran?: string | null } | { act: 'start'; platform: 'linux' | 'darwin' } | { act: 'restart'; platform: 'linux' | 'darwin'; process: string } | { act: 'there' });
type Live = { under: string; told: UpkeepRun; talk: Talk; stop: AbortController; session: SshSession | null; done: Promise<void> };

/** Why a run ended with nothing changed there; `values` are the reason's own. No `Error`: the upload takes one for the archive's. */
class Refused {
  constructor(readonly why: UpkeepRefusal, readonly values: Record<string, string> = {}, readonly technical = '') {}
}
/** The machine has all it needs, and nobody said what became of it. */
class Untold {}

/** The link's host as ssh is given it; one that is none any more leads nowhere. */
function reached({ host }: LinkRecord): SshTarget {
  try {
    return targetOfHost(host).target;
  } catch (error) {
    throw new Refused('no-such-host', {}, (error as Error).message);
  }
}
const valuesOf = (build: Build | null): Record<string, string> => ({ ...(build?.version != null && { version: build.version }), ...(build?.commit != null && { commit: build.commit }) });
const isRefusal = (reason: string): reason is UpkeepRefusal => (UPKEEP_REFUSALS as readonly string[]).includes(reason);

export function createUpkeepRuns(deps: UpkeepDeps): UpkeepRuns {
  const { app, log, now } = deps;
  const clock = { now, sleep: deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))) };
  const to: Build = { version: app.version, commit: app.sha };
  const questions = new Map<string, Question>();
  const runs = new Map<MachineRef, Live>();
  const taking = new Set<MachineRef>(); // a press on its way: its right and its step-up are being asked for
  let [asked, counted] = [0, 0];
  let closed = false;
  let links: Map<string, LinkRecord> | null = null;

  const stateOf = (machine: MachineRef) => deps.states().find(({ ref }) => ref === machine);
  const linkOf = (machine: MachineRef): LinkRecord | null => (links ??= new Map(deps.links.read(null).map((link) => [link.ref, link]))).get(machine) ?? null;
  const certified = (machine: MachineRef) => deps.session.current()?.view.certificates().certs.some(({ body }) => body.machine === machine) === true;
  /** Whether what was begun under it is whoever's is here; `other`: it is somebody else's, or under other keys; null: that can't be told now. */
  function whose(machine: MachineRef, under: string): 'theirs' | 'other' | null {
    const bound = deps.bound(machine);
    return bound.is === 'unread' ? null : bound.is === 'bound' && bound.binding === under ? 'theirs' : 'other';
  }
  const seen = () => [...runs.values()].filter(({ told, under }) => whose(told.machine, under) === 'theirs');
  const going = (machine: MachineRef) => runs.get(machine)?.told.end === null;

  // ---- What is told ----

  function heard(machine: MachineRef): Heard | null {
    const state = stateOf(machine);
    if (state?.state !== 'up' || state.capabilities === undefined) return null;
    const start = deps.start(machine);
    return { since: Date.parse(state.since), ...{ version: null, commit: null, ...buildNamed(state) }, older: !state.capabilities.includes(MACHINE_SAYS_CAPABILITY), start: start?.live === true ? start.start : null };
  }
  const kept: KeptUpkeep = createKeptUpkeep({ file: deps.file, heard, bound: deps.bound, changed: deps.changed, now, log });

  function status(): UpkeepStatus {
    const offers = deps.states().flatMap((machine) => {
      const offer = going(machine.ref) ? null : offerOf(machine, { link: linkOf(machine.ref), app, certified: certified(machine.ref) });
      return offer === null ? [] : [offer];
    });
    return { offers, runs: seen().map(({ told }) => told) };
  }
  let shown = '';
  function tell(): void {
    if (closed) return;
    const next = status();
    const text = JSON.stringify(next);
    if (text === shown) return;
    shown = text;
    deps.told(next);
  }
  /** Whether the machine's own word bars this person. Its silence doesn't: an update makes one. */
  function barredNow(machine: MachineRef): boolean {
    const state = stateOf(machine);
    const barred = state?.state === 'up' || state?.refusal !== undefined ? barredBy(state) : null;
    return barred !== null && barred !== 'unsaid';
  }
  function moved(): void {
    for (const [id, { machine, under }] of [...questions]) {
      if (whose(machine, under) !== 'other' && !barredNow(machine)) continue;
      questions.delete(id);
      deps.withdrawn(id);
    }
    for (const [machine, run] of runs) {
      if (whose(machine, run.under) !== 'other') continue;
      if (run.told.end !== null) runs.delete(machine); // what it found was found for another
      else if (run.told.stoppable) halt(run, 'rebound');
    }
    kept.look();
    tell();
  }
  const offs = [deps.onStates(moved), deps.onBound(moved), deps.links.onChanged(() => ((links = null), tell()))];

  function halt(run: Live, why: 'stopped' | 'rebound'): void {
    run.stop.abort(why);
    run.told = { ...run.told, stoppable: false };
    run.talk.end();
    void run.session?.close().catch(() => undefined);
  }

  function hold(question: Question): string {
    const id = String((asked += 1));
    questions.set(id, question);
    return id;
  }
  /** What the last look at it found is shown no more, and its question with it. */
  function unasked(machine: MachineRef): void {
    const end = runs.get(machine)?.told.end;
    if (end?.is === 'found' && end.finding.press !== null) questions.delete(end.finding.press.question);
  }

  // ---- A run ----

  function start(machine: MachineRef, under: string, link: LinkRecord, act: UpkeepRun['act'], work: (run: Live, session: SshSession) => Promise<RunEnd>, over: (end: RunEnd) => void = () => undefined): number {
    const run: Live = {
      under,
      told: { run: (counted += 1), machine, host: hostText(link.host), act, step: 'connecting', progress: null, prompt: null, stoppable: true, end: null },
      talk: createTalk({ live: () => run.told.end === null, changed: () => set(run, { prompt: run.talk.prompt() }) }),
      stop: new AbortController(), session: null, done: Promise.resolve(),
    };
    runs.set(machine, run);
    run.done = (async () => {
      let end: RunEnd;
      try {
        run.session = await deps.open(reached(link), run.talk.ask, run.stop.signal);
        if (run.stop.signal.aborted) throw new Refused('stopped');
        end = await work(run, run.session);
      } catch (error) {
        end = ended(run, error);
      }
      if (act === 'look' && end.is === 'refused') {
        const found = sshFound({ reason: end.why, values: end.values });
        if (found !== null) end = { is: 'found', finding: { found, at: new Date(now()).toISOString(), build: null, press: null, barred: null } };
      }
      await run.session?.close().catch(() => undefined);
      run.talk.end();
      run.talk.forget();
      log(`upkeep: ${act} of ${machine} ended ${end.is}${end.is === 'refused' ? ` ${end.why} at ${end.step}` : ''}`);
      over(end);
      set(run, { end, prompt: null, progress: null, stoppable: false });
      moved();
    })();
    tell();
    return run.told.run;
  }
  function set(run: Live, next: Partial<UpkeepRun>): void {
    run.told = { ...run.told, ...next };
    tell();
  }
  function ended(run: Live, error: unknown): RunEnd {
    const { talk, told: { step } } = run;
    const refused = (why: UpkeepRefusal, values: Record<string, string> = {}, technical = ''): RunEnd =>
      ({ is: 'refused', why, step, values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, talk.scrub(value)])), technical: talk.scrub(technical) });
    if (error instanceof Untold) return { is: 'unknown' };
    if (run.stop.signal.aborted) return refused(run.stop.signal.reason === 'rebound' ? 'rebound' : 'stopped');
    if (error instanceof Refused) return refused(error.why, error.values, error.technical);
    const { reason, values, technical } = failureOf(error);
    if (reason === 'cancelled') return refused('stopped', {}, technical);
    const origin = talk.refusedOrigin();
    const more = reason === 'host-key-refused' && origin !== null ? { origin } : hostKeyValues(reason, technical);
    return isRefusal(reason) ? refused(reason, { ...values, ...more }, technical) : refused('connection-lost', values, technical);
  }

  function written(record: OpenRecord, step: Parameters<OpenRecord['step']>[0]): void {
    try {
      record.step(step);
    } catch (error) {
      throw new Refused('unwritten', {}, (error as Error).message);
    }
  }
  /** From here the machine does it by itself. Everything is asked once more, and the step is on the disk, before it may. */
  async function letGo(run: Live, record: OpenRecord, under: string): Promise<void> {
    const { machine } = run.told;
    // Another device may have begun a list since the question, even while we copied the release.
    const setup = run.told.act !== 'start' && (await endsOf(machine)) === 'setup-running';
    const barred = await mayPress(machine, deps);
    if (barred !== null) throw new Refused(barred);
    if ((await deps.boundAt(machine)) !== under) throw new Refused('rebound');
    if (run.stop.signal.aborted) throw new Refused('stopped');
    if (setup) throw new Refused('setup-running');
    written(record, 'let-go');
    set(run, { stoppable: false });
  }

  // ---- The update ----

  /** Reads the machine and compares it with the org's state and the question. Null: the build asked for runs there. */
  async function compared(run: Live, session: SshSession, question: Extract<Question, { act: 'update' }>, keys: readonly string[]): Promise<{ there: MachineThere; key: string; ran: string | null; lies: boolean } | null> {
    set(run, { step: 'checking' });
    const { machine } = run.told;
    const there = await readThere(session);
    if (there.failed !== null) throw new Refused('unreadable', {}, there.failed);
    const { facts, key, identity, service } = there;
    if (service.is === 'untold') throw new Refused('unreadable', {}, 'the service manager there names no process, and doesn’t say that there is none');
    if (targetOf(facts)?.platform !== 'linux') throw new Refused('unsupported', { os: facts.os, arch: facts.arch }, facts.userland32 ?? '');
    if (facts.ref !== machine) throw new Refused('another-ref');
    if (key === null || !keys.includes(key)) throw new Refused('another-key');
    const refusal = refuseMachine(onlyUnread(facts) ? { ...facts, unitUnreadable: null } : facts, null);
    if (refusal !== null) throw refusal;
    const mine = { sha: app.sha!, order: app.order };
    if (service.is === 'runs' && identity?.sha === mine.sha) return null;

    const ran = releaseThere(there);
    const build = buildOfRelease(ran);
    const lies = facts.installed.state === 'identified' && facts.installed.identity.sha === mine.sha;
    const same = question.ran !== undefined ? question.ran === ran : question.from?.commit == null || sameCommit(question.from.commit, build?.commit);
    if ((!same && !(lies && service.is !== 'runs')) || ran === 'elsewhere') throw new Refused('changed', valuesOf(build));
    const stands = orderBuilds(mine, identity !== null ? { state: 'identified', identity } : ran === null ? { state: 'absent' } : { state: 'unknown' });
    if (stands === 'newer' || stands === 'incomparable' || stands === 'unknown') {
      const link = linkOf(machine);
      if (link !== null) deps.links.record({ ...link, mawsd: { sha: identity?.sha ?? null, stands, against: mine.sha, build: build?.commit ?? null } }); // so that it isn't offered again
      throw new Refused(stands === 'unknown' ? 'unknown-release' : stands);
    }
    return { there, key, ran, lies };
  }

  async function update(run: Live, session: SshSession, record: OpenRecord, question: Extract<Question, { act: 'update' }>, keys: readonly string[]): Promise<RunEnd> {
    const found = await compared(run, session, question, keys);
    if (found === null) return { is: 'current' };
    written(record, 'checked');
    const { there: { facts, current }, key, ran, lies } = found;
    const told = { ref: run.told.machine, key, ran, asked: app.sha! };
    const activateMs = UPDATE_LASTS_MS + UPDATE_MARGIN_MS / 2; // the installer gives up by itself before that
    let answer: InstallAnswer | null;
    let technical: string;
    let gone = false;
    let answered = false;
    const lettingGo = async () => {
      await letGo(run, record, question.under);
      gone = true;
    };
    try {
      if (lies) {
        // it lies there whole, so its own installer completes it, and nothing is copied. Its last piece is one word, for which
        // the command there waits, so that its time counts from then too
        async function* word(): AsyncGenerator<Uint8Array> {
          await lettingGo();
          set(run, { step: 'acting' });
          yield Buffer.from('go\n');
        }
        const root = `${facts.home}/.local/share/maws/mawsd/releases/${current!}`;
        const args = [`${root}/runtime/bin/node`, `${root}/out/main/mawsd.js`, '--profile', facts.profile, '--label', DEFAULT_LABEL, 'install', '--json', '--unprivileged', '--if-newer', '--update', JSON.stringify(told)];
        const ran = await session.run(remoteCommand({ sh: LYING_SH, args }), { stdin: word(), timeoutMs: activateMs });
        answer = readAnswer(ran.stdout);
        technical = `${ran.stdout}\n${ran.stderr}`.slice(-4_000).trim() || `mawsd install exited ${ran.code}`;
      } else {
        set(run, { step: 'fetching' });
        const { signal } = run.stop;
        const { arch } = targetOf(facts)!;
        const refusal = refuseMachine({ ...facts, unitUnreadable: null }, (await deps.packs.manifest({ signal })).packs[`linux-${arch}`]);
        if (refusal !== null) throw refusal;
        const fetched = await deps.packs.fetch(arch, ({ done, total }) => set(run, { progress: { done, total } }), { signal });
        if (signal.aborted) throw new Refused('stopped');
        written(record, 'copying');
        set(run, { step: 'copying', progress: null });
        const carrying: SshSession = { ...session, run: async (...of) => {
          const ran = await session.run(...of);
          answered = true;
          return ran;
        } };
        const sent = await sendAndInstall(carrying, facts, fetched, ({ phase, done, total }) => set(run, phase === 'copy' ? { progress: { done, total } } : { step: 'acting', progress: null }), {
          confirmed: told, room: UPDATE_ROOM_BYTES, lettingGo, activateMs, redact: run.talk.scrub,
        });
        ({ answer, printed: technical } = sent);
      }
    } catch (error) {
      if (!gone || (answered && ['copy', 'no-room'].includes(failureOf(error).reason))) throw error; // the machine said that it didn't unpack, so nothing began
      throw new Untold(); // it has all it needs: the connection ended, or its time here
    }
    if (answer === null) throw new Refused('broken-off', {}, technical);
    if (!answer.ok && answer.reason === 'under-way') throw new Untold(); // its service manager is at the restart still
    if (answer.ok) return { is: answer.unit === 'unchanged' ? 'current' : 'in' };
    throw refusalOf(answer);
  }
  function refusalOf({ reason, detail, what, there, user }: Extract<InstallAnswer, { ok: false }>): Refused {
    if (reason === 'changed') return what === 'ref' ? new Refused('another-ref', {}, detail) : what === 'key' ? new Refused('another-key', {}, detail) : new Refused('changed', valuesOf(buildOfRelease(there ?? null)), detail);
    return reason !== 'copy' && isRefusal(reason) ? new Refused(reason, user === undefined ? {} : { user }, detail) : new Refused('install', {}, detail);
  }

  // ---- The start and the restart ----

  async function serve(run: Live, session: SshSession, record: OpenRecord, question: Extract<Question, { act: 'start' | 'restart' }>, keys: readonly string[]): Promise<RunEnd> {
    const script = serviceScript(question.platform, { ref: run.told.machine, keys }, question);
    set(run, { step: 'acting' });
    await letGo(run, record, question.under);
    let ran: Awaited<ReturnType<SshSession['run']>>;
    try {
      ran = await session.run({ script }, { timeoutMs: ACT_MS });
    } catch {
      throw new Untold();
    }
    const did = readActed(ran.stdout);
    if (did === 'started') return { is: 'in' };
    if (did === 'runs') return { is: 'current' };
    if (did === null) throw new Refused('broken-off', {}, ran.stderr.slice(-4_000));
    throw new Refused(did === 'another' ? 'changed' : did === 'failed' ? 'service' : did, {}, ran.stderr.slice(-4_000));
  }

  // ---- The look ----

  async function look(run: Live, session: SshSession, under: string, keys: readonly string[]): Promise<RunEnd> {
    const { machine } = run.told;
    set(run, { step: 'checking' });
    const seen = await lookAt(session, { ref: machine, keys, app: app.sha === null || certified(machine) ? null : { sha: app.sha, order: app.order } }, clock);
    const at = new Date(now()).toISOString();
    const finding: Finding = { found: seen.found, at, build: seen.build, press: null, barred: null };
    if (seen.press === null) return { is: 'found', finding };
    const barred = await mayPress(machine, deps);
    if ((await deps.boundAt(machine)) !== under) throw new Refused('rebound');
    if (barred !== null) return { is: 'found', finding: { ...finding, barred } };
    const platform = seen.platform!;
    if (seen.press === 'update') {
      const facts: UpdateFacts = { from: seen.build, to, way: { by: 'ssh', host: run.told.host }, ends: null, asOf: at };
      return { is: 'found', finding: { ...finding, press: { act: 'update', question: hold({ machine, under, act: 'update', from: seen.build, ran: seen.ran }), facts } } };
    }
    const question = hold(seen.press === 'start' ? { machine, under, act: 'start', platform } : { machine, under, act: 'restart', platform, process: seen.process! });
    return { is: 'found', finding: { ...finding, press: { act: seen.press, question } } };
  }

  /** What an update there stops, by the machine's own word; null: it can't say. */
  async function endsOf(machine: MachineRef, chats?: readonly string[]): Promise<UpdateFacts['ends'] | 'setup-running'> {
    const link = deps.remote(machine);
    if (link?.peerCapabilities()?.includes(MACHINE_RESTART_CAPABILITY) !== true) return null;
    const answer = await link.call(MACHINE_STOPS_CALL, { of: 'update', ...(chats !== undefined && chats.length > 0 && { chats: [...chats] }) }, { oneChannel: true, timeoutMs: STOPS_MS }).catch(() => null);
    if (answer?.ok === false && answer.error.code === 'setup-running') return 'setup-running';
    const read = StopsSchema.safeParse(answer?.ok === true ? answer.output : null);
    return read.success ? { stops: read.data.stops.map(namedOf), goesOn: read.data.goesOn.map(namedOf), known: read.data.known } : null;
  }

  const refused = (why: Extract<Begun, { is: 'refused' }>['why']): Begun => ({ is: 'refused', why });

  return {
    status,
    of: (machine) => kept.of(machine),
    departures: kept.departures,
    async ask(machine, chats) {
      const busy = () => going(machine) || taking.has(machine);
      if (busy()) return { answered: false, why: 'busy' };
      const state = stateOf(machine);
      const link = linkOf(machine);
      if (state === undefined || certified(machine) || !isOlder(state, link, app)) return { answered: false, why: 'not-older' };
      const barred = await mayPress(machine, deps);
      if (barred !== null) return { answered: false, why: barred };
      const under = await deps.boundAt(machine);
      if (under === null) return { answered: false, why: 'unread' };
      const from = buildNamed(state);
      const way = wayOf(state, link);
      const ends = await endsOf(machine, chats);
      const since = await mayPress(machine, deps); // the machine took its time over that
      if (since !== null) return { answered: false, why: since };
      if ((await deps.boundAt(machine)) !== under) return { answered: false, why: 'unread' };
      if (busy()) return { answered: false, why: 'busy' };
      if (ends === 'setup-running') return { answered: false, why: ends };
      const question = way.by === 'there' ? null : hold(way.by === 'ssh' ? { machine, under, act: 'update', from } : { machine, under, act: 'there' });
      return { answered: true, question, facts: { from, to, way, ends, asOf: new Date(now()).toISOString() } };
    },
    async look(machine) {
      if (going(machine) || taking.has(machine)) return refused('busy');
      const link = linkOf(machine);
      if (link === null || closed) return refused('no-link');
      taking.add(machine);
      try {
        const under = await deps.boundAt(machine);
        const keys = await keysOf(deps.session, machine, now());
        if (under === null || keys === null || closed) return refused('rebound');
        unasked(machine);
        return { is: 'begun', run: start(machine, under, link, 'look', (run, session) => look(run, session, under, keys)) };
      } finally {
        taking.delete(machine);
      }
    },
    async begin(machine, id) {
      if (going(machine) || taking.has(machine)) return refused('busy');
      const question = questions.get(id);
      const held = () => questions.get(id) === question;
      if (question?.machine !== machine) return refused('changed');
      const link = linkOf(machine);
      if ((link === null && question.act !== 'there') || closed) return refused('no-link');
      taking.add(machine);
      try {
        const barring = async (): Promise<Begun | null> => {
          if ((await deps.boundAt(machine)) !== question.under) return refused('rebound');
          const barred = await mayPress(machine, deps);
          return barred === null ? null : refused(barred);
        };
        const barred = await barring();
        if (barred !== null) return barred;
        if (!held()) return refused('changed');
        if (question.act === 'there' || link === null) {
          const setup = (await endsOf(machine)) === 'setup-running';
          return (await barring()) ?? (!held() ? refused('changed') : setup ? refused('setup-running') : { is: 'begun', run: null });
        }
        const { act } = question;
        const signedIn = deps.session.current();
        const keys = await keysOf(deps.session, machine, now());
        if (signedIn === null || keys === null) return refused('rebound');
        const args = { key: keys, ...(question.act === 'update' ? { build: app.sha! } : question.act === 'restart' ? { process: question.process } : {}) };
        if (!(await confirmed(signedIn, machine, act, args))) return (await barring()) ?? refused(held() ? 'not-confirmed' : 'changed');
        const since = await barring(); // a person takes their time over it
        if (since !== null) return since;
        if (!held()) return refused('changed');
        if (closed) return refused('no-link');
        let record: OpenRecord;
        try {
          record = kept.begin(machine, question.under, { act, from: question.act === 'update' ? question.from : null, to: question.act === 'update' ? to : null, start: deps.start(machine)?.start ?? null });
        } catch (error) {
          log(`upkeep: ${question.act} of ${machine} wasn't begun, it couldn't be written down: ${(error as Error).message}`);
          return refused('unwritten');
        }
        for (const [each, { machine: of }] of [...questions]) {
          if (of !== machine) continue;
          questions.delete(each); // what they asked about is over
          if (each !== id) deps.withdrawn(each);
        }
        const work = (run: Live, session: SshSession) => (question.act === 'update' ? update(run, session, record, question, keys) : serve(run, session, record, question, keys));
        const over = (end: RunEnd) => {
          if (end.is === 'in' || end.is === 'unknown') return record.end(end.is);
          if (end.is === 'refused' && end.why === 'broken-off') return record.end('unknown'); // ended there in the middle, after the flip or before it
          if (!closed || end.is !== 'refused' || end.why !== 'stopped') record.drop(); // a quit leaves it, to be told that MAWS closed
        };
        return { is: 'begun', run: start(machine, question.under, link, act, work, over) };
      } finally {
        taking.delete(machine);
      }
    },
    answer({ run, prompt, answer }) {
      for (const { told, talk } of seen()) if (told.run === run && told.end === null) talk.answer(prompt, answer);
    },
    cancel(id) {
      const run = seen().find(({ told }) => told.run === id);
      if (run === undefined || !run.told.stoppable) return false;
      halt(run, 'stopped');
      tell();
      return true;
    },
    dismiss(machine) {
      if (taking.has(machine)) return; // what is put away may be what is being confirmed
      if (seen().some(({ told }) => told.machine === machine && told.end === null)) return;
      unasked(machine);
      if (!going(machine)) runs.delete(machine);
      kept.dismiss(machine);
      tell();
    },
    async close() {
      closed = true;
      offs.forEach((off) => off());
      kept.stop();
      for (const run of runs.values()) {
        if (run.told.end !== null) continue;
        run.stop.abort();
        run.talk.end();
        void run.session?.close().catch(() => undefined);
      }
      await Promise.all([...runs.values()].map(({ done }) => done));
    },
  };
}
