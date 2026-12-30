// Main's handlers for the session service's X2 commands (C10 execution document, "X2 additions"), kept apart from the
// service so `SessionService` stays free of Electron for its tests; registered on the services bus (P5 O3-C). A refused intent command maps to X2's envelope: an
// invalid field is `invalid_input` with the field in `issues`; `starting`, `retained_worktree` and the rest are
// `internal` with their message. Anything else a handler throws is `internal` at the router (a fail-closed holder
// read's `holder registry unreadable: …` included).
import type { AppSessionId, MessageUuid, ProjectId } from '@shared/graph/ids';
import { ipcError } from '@shared/ipc/errors';
import type { SetupIntentPatch } from '@shared/sessions/intent';
import type { HostState } from '@shared/ipc/schema';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import { HostCommandError } from '@shared/host/runtime';
import type { ServicesBus } from '@shared/spine/bus';
import { CeilingRefused, IntentRefused, type SessionService } from './service';
import { HostError } from './context'; // P2-A
import { WakeRefused } from './waking'; // RW10 G2
import { InvalidSideInput } from '@shared/anchor/invalid'; // E3; UX wave U5a: moved to shared
import type { LaunchMode } from '@shared/sessions/select-source'; // P5 O3-D M4
import { CONVERSATION_ACTS } from './rewind-note'; // P5 O3-D M4

// The runtime hands a handler the schema's parsed value; the ids in it passed the branded id schemas, which is what the
// brands stand for (as C4's handlers read them).
// P5 O3-D M4 (D18): in launch mode `index` the rewind's last-act note and the conversation acts that clear it are
// intercepted on their way to the engine host (rewind-note.ts), and from M5a (D47) lane B's claimed `host.op` that runs
// one of them; in mode `scenario` no engine runs, and the e2e fixture
// seams intercept some of those names themselves. Answers the intercepts' removal, for the root's stop.
export function registerSessionServiceHandlers(service: SessionService, { register, intercept }: Pick<ServicesBus, 'register' | 'intercept'>, mode: LaunchMode): () => void {
  const id = (appSessionId: string) => appSessionId as AppSessionId;
  register('session.trust.check', ({ directory }) => service.trustCheck(directory));
  register('session.create', ({ projectId, location }) => relay(() => service.create({ projectId: projectId as ProjectId | null, location })));
  register('session.intent.get', ({ appSessionId }) => service.getIntent(id(appSessionId)));
  register('session.intent.list', async () => ({ intents: await service.listIntents() }));
  register('session.intent.patch', ({ appSessionId, patch }) => relay(() => service.patch(id(appSessionId), patch as SetupIntentPatch)));
  register('session.intent.release', ({ appSessionId }) => relay(() => service.release(id(appSessionId))));
  register('session.intent.discard', ({ appSessionId }) => relay(() => service.discard(id(appSessionId))));
  register('session.intent.resolveWorktree', ({ appSessionId, resolution }) => relay(() => service.resolveRetainedWorktree(id(appSessionId), resolution)));
  register('session.start', ({ appSessionId, message, options }) => relay(() => service.startSession(id(appSessionId), { message, options })));
  // ticket 851, M3: the window's prestart of a New chat's engine under the token it minted, and its withdraw by that token
  // (neither refuses)
  register('session.intent.prestart', ({ appSessionId, token }) => service.prestart(id(appSessionId), token));
  register('session.intent.prestart.withdraw', ({ appSessionId, token }) => service.withdrawPrestart(id(appSessionId), token));
  // P2-A (X16): the one acquisition entry; a host that cannot answer is `host_unavailable`, so the supervisor's banner
  // returns for it as for the other launches (LAUNCHES in supervisor-notices.ts)
  // Observation set 4's review: one under an operation's claim is another machine's, its auto fallback held to the ceiling
  register('session.acquire', ({ appSessionId, reason, options, pressed }, { op }) => relayHost(() => (op === undefined ? service.acquire(id(appSessionId), reason, options) : service.acquireFromAnotherMachine(id(appSessionId), reason, options, pressed))));
  // the UX wave (U9, M2): a fork under an operation's claim is another machine's, composed here and held to the ceiling
  register('session.fork', ({ appSessionId, target, message, rewindTo }, { op }) => {
    const args = { message, rewindTo: rewindTo as MessageUuid | null };
    return op === undefined ? relay(() => service.fork(id(appSessionId), target, args)) : relayCeiling(() => service.forkFromAnotherMachine(id(appSessionId), target, args));
  });
  register('session.archive', ({ appSessionId, onlyIfIdle, unlessWorking }) => service.archive(id(appSessionId), { onlyIfIdle, unlessWorking }));
  register('session.takeOverPane', ({ pid }) => service.takeOverPane(pid));
  register('session.takeOver', ({ appSessionId, holder, paneId }) => service.takeOver(id(appSessionId), holder, paneId)); // W7
  register('session.worktree.preview', ({ appSessionId }) => service.checkWorktree(id(appSessionId)));
  register('session.worktree.remove', ({ appSessionId, shown, discard }) => service.removeWorktree(id(appSessionId), shown, discard));
  register('session.delete', ({ appSessionId, stopIfLive, shown }, { op, remote }) => {
    if ((remote || op) && !shown) throw new Error('Open the delete dialog again.');
    return service.remove(id(appSessionId), stopIfLive, shown);
  });
  register('session.addDirectory', (input, { op }) => service.addDirectory(input, op));
  register('session.rename', ({ appSessionId, title }, { reader }) => service.rename(id(appSessionId), title, reader)); // U9 (R9): a reader's answer is their own reading
  register('session.revealPath', ({ path }, { client }) => service.revealPath(path, client));
  register('session.deletions.list', async () => ({ manifests: await service.listDeletions() }));
  register('session.deletions.keep', ({ appSessionId }) => service.keepDeletion(id(appSessionId)));
  register('session.deletions.preview', ({ appSessionId }, { remote }) => service.previewDeletion(id(appSessionId), remote));
  // E3 start: the side namespace's main commands (E3 execution document, Design §3, §8 and §9)
  // RW10 G10: one under an operation's claim is another machine's, held to the ceiling as its fork is
  register('side.thread.open', ({ appSessionId, from }, { op }) => relaySide(['from'], () => (op === undefined ? service.openSideThread(id(appSessionId), from) : relayCeiling(() => service.openSideThreadFromAnotherMachine(id(appSessionId), from)))));
  register('side.sendToMain', (input) => relaySide([], () => service.sendToMain(input)));
  register('side.screenshot.preview', ({ appSessionId, screenshot }) => relaySide([], () => service.screenshotPreview(id(appSessionId), screenshot.path))); // E11 F2b (Q4)
  // E3 end
  // P5 O3-D M4 start
  if (mode !== 'index') return () => {};
  const removals = [
    intercept('session.rewind', (input) => service.rewind(input)),
    ...CONVERSATION_ACTS.map((name) => intercept(name, (input) => service.conversationAct(name, input))),
    intercept('host.op', (input) => service.claimedOp(input)), // P5 O3-D M5a (D47): a phone's act, claimed in the engine host's op ledger
  ];
  return () => {
    for (const remove of removals) remove();
  };
  // P5 O3-D M4 end
}

// The engine host answers: its first launch is ready, or it has given up (a crashed host answers `host_unavailable`,
// which the service records per intent rather than waiting forever).
// E10: ready means streaming (after main's resync and the `ready` line): the boot's commands whose effect reaches main
// only as an event (`session.forget`'s `session.forgotten`, which retires the id's attention) are sent once the host's
// events reach main.
export function engineHostSettled(hosts: Pick<HostSupervisor, 'snapshot' | 'onState' | 'onStreaming' | 'streaming'>): Promise<void> {
  return new Promise((resolve) => {
    const crashed = (state: HostState) => state.state === 'crashed';
    if (hosts.streaming('engine-host') || crashed(hosts.snapshot('engine-host'))) return resolve();
    const settle = () => {
      offs.forEach((off) => off());
      resolve();
    };
    const offs = [hosts.onState('engine-host', (state) => crashed(state) && settle()), hosts.onStreaming('engine-host', settle)];
  });
}

// E3: a side input main refuses (a screenshot, an oversized first message) is `invalid_input` at its path under `at`,
// where the command's input holds the comment; every other refusal, the host's included, stays `internal`, verbatim.
async function relaySide<T>(at: string[], call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof InvalidSideInput)) throw error;
    throw new HostCommandError(ipcError('invalid_input', error.message, [{ path: [...at, ...error.path], message: error.message }]));
  }
}

// The UX wave (U9, M2): a fork, or a side thread, from another machine above the machine's ceiling is `internal` with the refusal and the
// mode in `issues`, which the asking device words (src/main/lane-b/remote-outcomes.ts); every other throw as `relay`'s.
async function relayCeiling<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await relay(call);
  } catch (error) {
    if (error instanceof CeilingRefused) throw new HostCommandError(ipcError('internal', error.message, { refusal: 'ceiling', mode: error.mode }));
    throw error;
  }
}

// P2-A: the engine host's own `host_unavailable` keeps its code across main's handler; every other throw is `internal`.
async function relayHost<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof HostError && error.code === 'host_unavailable') throw new HostCommandError(ipcError('host_unavailable', error.message));
    if (error instanceof WakeRefused) throw new HostCommandError(ipcError('internal', error.message, { refusal: error.why })); // RW10 G2
    throw error;
  }
}

async function relay<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof IntentRefused) {
      throw new HostCommandError(
        error.reason === 'invalid' ? ipcError('invalid_input', error.message, [{ path: ['patch', error.field ?? 'location'], message: error.message }]) : ipcError('internal', error.message),
      );
    }
    throw error;
  }
}
