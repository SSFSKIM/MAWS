// The session service under test (C10 execution document, M3 pins: "vitest node with a fake host answering C3's
// commands from scripts, the real index on a temp file, a scratch repository, a temp CLAUDE_CONFIG_DIR with a
// synthetic `.claude.json`"): C4's real index and its session source folding the fake host's statuses (so a launch's
// pin binds the record as it would live), the real worktree service over a scratch-repository git runner, the real
// intent store under a temp userData, and a temp HOME. `restart()` is the app quitting and starting again over the same
// disk: a new service, a new host with an empty process table, the same index file, intents and store files.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AppSessionId, SessionId } from '../../src/shared/graph/ids';
import type { EventName, EventPayload } from '../../src/shared/ipc/schema';
import type { SetupIntent } from '../../src/shared/sessions/intent';
import type { SetupEvent } from '../../src/shared/sessions/setup';
import { slugOf } from '../../src/engine-host/fs/paths';
import { createGitRunner } from '../../src/services/git/runner';
import { WorktreeService } from '../../src/services/git/worktrees';
import { Index } from '../../src/services/index/index';
import { IndexSessionSource } from '../../src/services/index/source';
import { BootstrapNotes, FileIntentStore } from '../../src/services/sessions/intents';
import { SessionService } from '../../src/services/sessions/service';
import type { SessionServiceDeps } from '../../src/services/sessions/context'; // C12
import type { AcquisitionMemory } from '../../src/services/sessions/availability'; // P2-A
import type { C10Settings } from '../../src/services/sessions/launch-mapping';
import type { ReplaySeam } from '../../src/services/sessions/replay-seam';
import type { SessionReadModel } from '../../src/services/sessions/read-model'; // P2-A M3
import { FakeEngineHost, type RestartOptions } from './session-host';
import { TrustStoreFixture } from './trust-store';

const noopWriter = { observeRecord: () => {}, observeRemoved: () => {}, observeProject: () => {}, observeProjectRemoved: () => {}, setDigest: () => {} };

export interface HarnessOptions {
  settings?: () => C10Settings;
  replay?: ReplaySeam | null;
  watchdogMs?: number;
  stopWaitMs?: number;
  launchGate?: SessionServiceDeps['launchGate']; // C12: main's launch gate
  userDefaults?: SessionServiceDeps['userDefaults']; // W3: the user's settings.json as main reads it
  seedIndex?: (path: string) => void; // writes the index file before the app opens it (an older build's history)
  browserBackend?: SessionServiceDeps['browserBackend']; // E13: the session's cua socket
  ownerChannel?: (index: Index) => NonNullable<SessionServiceDeps['ownerChannel']>; // P2-C: the to-human lane's launch decision over the index
  exitWaitMs?: number; // P2-A: how long an acquisition waits out a process still exiting
  takeOver?: SessionServiceDeps['takeOver']; // P2-A: the take-over's seams (`claude stop`, the registry wait)
  readModel?: SessionReadModel; // P2-A M3: main's read model, fed by the index source and the service's acquisition memory (its digests carry availability)
  port?: SessionServiceDeps['port']; // P5 O1 M3: the client port's reveal (default: revealed)
  env?: Record<string, string>; // P5 O7 M9: more of the engine's environment (e.g. CLAUDE_CODE_CUSTOM_OAUTH_URL)
  aboveCeiling?: SessionServiceDeps['aboveCeiling']; // the UX wave (U9, M2): the machine's ceiling for a fork from another machine
  // ticket 851, M3: the spine root's owner of its prestarts (absent: none); the link is the fake host's and the cua
  // socket's lookup `browserBackend` unless given
  prestart?: Pick<NonNullable<SessionServiceDeps['prestart']>, 'owner'> & Partial<NonNullable<SessionServiceDeps['prestart']>>;
  sheet?: SessionServiceDeps['sheet']; // the question sheet's C5: the sheet's home and a read of a record with what it found (absent: no sheet service)
}

export class SessionHarness {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-c10-service-')));
  readonly userData = join(this.root, 'userData');
  readonly home = join(this.root, 'home');
  readonly work = join(this.root, 'work'); // a plain directory, not a repository
  readonly trust = new TrustStoreFixture();
  readonly index: Index;
  readonly events: { name: string; payload: unknown }[] = [];
  readonly trashed: string[] = [];
  readonly releaseEnded: string[] = []; // MAWS #974: the engine sessions whose sminos release was asked to end
  trashFails: ((path: string) => string | null) | null = null;
  // A crash point: a write the gate matches never completes (the app died before it landed). The gate belongs to one
  // boot's intent store: after `restart()` the old run stays hung at it for good (a dead app writes nothing more), and
  // the new boot starts with an open gate. `gateReached` says the old run got there, which is the crash point itself;
  // the intent file on disk is not, because a rename is visible before the writer's continuation runs.
  private gate = new CrashGate();
  get hangPut(): CrashGate['hangPut'] {
    return this.gate.hangPut;
  }
  set hangPut(match: CrashGate['hangPut']) {
    this.gate.hangPut = match;
  }
  get hangRemove(): boolean {
    return this.gate.hangRemove;
  }
  set hangRemove(hang: boolean) {
    this.gate.hangRemove = hang;
  }
  get gateReached(): boolean {
    return this.gate.reached;
  }
  host: FakeEngineHost;
  service!: SessionService;
  readonly memory = new Map<string, AcquisitionMemory>(); // P2-A: what the service published for each session (the read model's input)
  worktrees!: WorktreeService; // the instance the service holds (a test may wrap its methods)
  private stopSource: () => void = () => {};

  constructor(private readonly opts: HarnessOptions = {}) {
    mkdirSync(this.userData, { recursive: true });
    mkdirSync(this.home, { recursive: true });
    mkdirSync(this.work, { recursive: true });
    opts.seedIndex?.(join(this.userData, 'index.sqlite'));
    this.index = new Index(join(this.userData, 'index.sqlite'));
    this.host = new FakeEngineHost();
    this.boot();
  }

  get env(): NodeJS.ProcessEnv {
    return { PATH: process.env.PATH, HOME: this.home, CLAUDE_CONFIG_DIR: this.trust.configHome, ...this.opts.env };
  }

  private boot(): void {
    const source = new IndexSessionSource(this.index, this.host, { emit: (name, payload) => this.record(name, payload), tickMs: 1 });
    this.stopSource = this.opts.readModel ? this.opts.readModel.register(source) : source.start(noopWriter);
    const git = createGitRunner({ env: { PATH: process.env.PATH, HOME: this.home } });
    const worktrees = (this.worktrees = new WorktreeService({ git, holders: { dispatch: this.host.dispatch, sessions: this.index.sessions } }));
    this.service = new SessionService({
      index: this.index,
      host: { dispatch: this.host.dispatch, onEvent: this.host.onEvent, onReady: this.host.onReady, capabilities: () => this.host.capabilities }, // E10: onReady; P5 O7 M9: capabilities
      git,
      worktrees,
      intents: gatedIntents(new FileIntentStore(join(this.userData, 'sessions', 'intents')), this.gate),
      bootstraps: new BootstrapNotes(join(this.userData, 'sessions', 'bootstraps')),
      userData: this.userData,
      chatFolders: join(this.home, 'MAWS'),
      env: this.env,
      emit: (name, payload) => this.record(name, payload),
      trash: async (path) => {
        const failure = this.trashFails?.(path) ?? null;
        if (failure !== null) throw new Error(failure);
        rmSync(path, { recursive: true, force: true });
        this.trashed.push(path);
      },
      port: this.opts.port ?? { reveal: async () => ({ revealed: true }) },
      releaseEnd: ({ session }) => void this.releaseEnded.push(session), // MAWS #974
      replay: this.opts.replay ?? null,
      settings: this.opts.settings,
      launchGate: this.opts.launchGate, // C12
      browserBackend: this.opts.browserBackend, // E13
      ownerChannel: this.opts.ownerChannel?.(this.index), // P2-C
      userDefaults: this.opts.userDefaults, // W3
      acquisitions: {
        observeAcquisition: (appSessionId, memory) => {
          this.memory.set(appSessionId, memory);
          this.opts.readModel?.observeAcquisition(appSessionId, memory);
        },
      }, // P2-A
      takeOver: this.opts.takeOver, // P2-A
      timing: { watchdogMs: this.opts.watchdogMs ?? 2_000, stopWaitMs: this.opts.stopWaitMs ?? 200, ...(this.opts.exitWaitMs !== undefined && { exitWaitMs: this.opts.exitWaitMs }) },
      log: () => {},
      systemRoot: join(this.root, 'system'), // P5 O7 M9: never the machine's own managed settings
      ...(this.opts.aboveCeiling === undefined ? {} : { aboveCeiling: this.opts.aboveCeiling }), // U9 (M2)
      // ticket 851, M3 (and its fix wave: the link the generations are scoped to, and the cua socket's pure lookup)
      ...(this.opts.prestart === undefined ? {} : { prestart: { link: this.host.link, browserSocketPath: this.opts.browserBackend ?? (() => null), ...this.opts.prestart } }),
      ...(this.opts.sheet === undefined ? {} : { sheet: this.opts.sheet }), // the question sheet's C5
    });
  }

  private record<N extends EventName>(name: N, payload: EventPayload<N>): boolean {
    this.events.push({ name, payload });
    return true;
  }

  async start(): Promise<this> {
    await this.service.start();
    return this;
  }

  // The app quits and starts again: nothing it ran survives but the disk. E10: with `keep` the detached supervisor kept
  // its rows; with `unavailable` main cannot reach it until `host.becomeReady()` (FakeEngineHost.afterRestart).
  async restart(opts: RestartOptions = {}): Promise<void> {
    this.gate = new CrashGate(); // the old store keeps its own, still closed
    this.service.dispose();
    this.stopSource();
    this.host = this.host.afterRestart(opts);
    this.boot();
    await this.service.start();
  }

  setupEvents(appSessionId: string): SetupEvent[] {
    return this.events.filter((e) => e.name === 'session.setup' && (e.payload as SetupEvent).appSessionId === appSessionId).map((e) => e.payload as SetupEvent);
  }

  // Resolves when the setup of `appSessionId` has told `ready` or `failed` (after the n-th such end, counting from 1).
  async settled(appSessionId: string, nth = 1, timeoutMs = 5_000): Promise<SetupEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const ends = this.setupEvents(appSessionId).filter((e) => e.phase === 'ready' || e.phase === 'failed');
      if (ends.length >= nth) return ends[nth - 1]!;
      if (Date.now() > deadline) throw new Error(`no end of setup ${nth} for ${appSessionId}; phases: ${this.setupEvents(appSessionId).map((e) => `${e.phase}:${e.detail}`).join(', ')}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  async until(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('timed out waiting');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  removed(appSessionId: string): boolean {
    return this.events.some((e) => e.name === 'session.removed' && (e.payload as { appSessionId: string }).appSessionId === appSessionId);
  }

  // The transcript a launch in `cwd` pinned to `sessionId` would write under the temp config home.
  writeTranscript(cwd: string, sessionId: SessionId | string, lines = '{"type":"user"}\n'): string {
    const path = join(this.trust.configHome, 'projects', slugOf(realpathSync(cwd)), `${sessionId}.jsonl`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines);
    return path;
  }

  trustDirectory(...directories: string[]): void {
    this.trust.write(Object.fromEntries(directories.map((d) => [d, { hasTrustDialogAccepted: true }])));
  }

  dir(name: string): string {
    const path = join(this.root, name);
    mkdirSync(path, { recursive: true });
    return path;
  }

  dispose(): void {
    this.service.dispose();
    this.stopSource();
    this.index.close();
    this.trust.dispose();
    rmSync(this.root, { recursive: true, force: true });
  }
}

export const idOf = (s: string) => s as AppSessionId;

// One boot's crash point: a matching `put`, or any `remove`, never completes; `reached` once one was held there.
class CrashGate {
  hangPut: ((intent: SetupIntent) => boolean) | null = null;
  hangRemove = false;
  reached = false;
}

function gatedIntents(store: FileIntentStore, gate: CrashGate): FileIntentStore {
  const put = store.put.bind(store);
  const remove = store.remove.bind(store);
  const hold = () => {
    gate.reached = true;
    return new Promise<never>(() => {});
  };
  store.put = (intent) => (gate.hangPut?.(intent) ? hold() : put(intent));
  store.remove = (id) => (gate.hangRemove ? hold() : remove(id));
  return store;
}
