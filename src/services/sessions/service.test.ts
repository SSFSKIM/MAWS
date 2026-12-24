import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { preAmendmentIndex, sessionIdFor, summary } from '../../../test/support/index-fixture';
import { validateEventPayload } from '@shared/ipc/validate';
import { SessionHarness } from '../../../test/support/session-harness';
import { installToHumanPlugin } from '../../../test/support/to-human-plugin'; // P4-R7z
import { DOWN_RELAY, OK_RELAY } from '../../../test/support/session-host';
import { storeLabel } from './record-actions';
import { CeilingRefused } from './service'; // U9 (M2)
import { directRouteRefusal } from './start-guards';
import { RETRY_DETAIL, RETRY_REASON } from './resume'; // C3 corrective
import { ScratchRepo } from '../../../test/support/scratch-repo'; // C12
import { OwnerChannelLaunches } from '../owner/launch'; // P2-C
import { LEGACY_CONTRACT_7, NATIVE_TO_HUMAN_ENV, TO_HUMAN_MIRROR_VERSION, TO_HUMAN_SUPPLEMENT, TO_HUMAN_SUPPLEMENT_ENGINE, TO_HUMAN_SUPPLEMENT_SHEET } from '@shared/owner/contract'; // P2-C; U2b: the mirror's number by name; board ticket 421: supplement 4; the question sheet's C5: supplement 5
import { userScopeProfile } from '@shared/engine/launch-profile'; // P4-A2
import type { StartOptions } from '@shared/ipc/schema/session'; // P5 O7 M9
import { ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY, ENGINE_ROUTE_MACHINE_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol'; // P5 O7 M9; board ticket 421; the question sheet's C5
import { C10_SETTING_DEFAULTS, type C10Settings } from './launch-mapping'; // P5 O7 M9; board ticket 421: the defaults
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import type { SessionRecord } from '@shared/graph/session'; // board ticket 421
import type { SheetModel } from '@shared/sheet/model'; // the question sheet's C5
import { MAWS_TOOLS_UNSUPPORTED } from './served-set'; // board ticket 421
import { machineRouteRefusal, ROUTE_RELAY_UNSUPPORTED, ROUTE_UNSUPPORTED } from './machine-route'; // P5 O7 M9
// The question sheet's C7: the e2e seam that serves a stored `maws` as `ask`, as before the flip (served-set.ts)
const SERVE_ASK = { MAWS_E2E: '1', MAWS_E2E_SERVE_ASK: '1' };

// The service is Electron-free (its handlers are service-register.ts's).
vi.mock('electron', () => {
  throw new Error('SessionService must not load Electron');
});

const OK_MESSAGE = { content: 'Reply OK', display: 'Reply OK' };
const NO_OUTPUT_TEXT = 'the engine wrote nothing in the 30 s after it started; initialize was not answered'; // C3 corrective
const DRAFT = { doc: { type: 'doc' }, attachments: [], updatedAt: '2026-09-29T00:00:00.000Z' };

function intentFile(h: SessionHarness, id: string): SetupIntent | null {
  const path = join(h.userData, 'sessions', 'intents', `${id}.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as SetupIntent) : null;
}

describe('session service', () => {
  let h: SessionHarness;
  beforeEach(async () => {
    h = await new SessionHarness().start();
  });
  afterEach(() => h.dispose());

  const create = async (path = h.work) => (await h.service.create({ projectId: null, location: { kind: 'directory', path } })).appSessionId;

  describe('intents', () => {
    // W3 (charter D-18 and §5.1 as amended 2026-10-01): the user's permissions.defaultMode seeds a new intent's mode
    it("create seeds the mode from the user's defaultMode", async () => {
      h.dispose();
      h = await new SessionHarness({ userDefaults: async () => ({ model: null, effortLevel: null, defaultMode: 'acceptEdits' }) }).start();
      const { intent } = await h.service.create({ projectId: null, location: null });
      expect(intent.permissionMode).toBe('acceptEdits');
    });

    it('create persists an intent file, publishes it, and makes no record and no launch', async () => {
      const { appSessionId, intent } = await h.service.create({ projectId: null, location: null });
      expect(intentFile(h, appSessionId)).toEqual(intent);
      expect(intent).toMatchObject({ kind: 'create', gateway: 'gateway', trust: 'unanswered', trustKey: null, message: null, draft: null, model: null, permissionMode: 'auto' }); // W3: no user defaultMode, so MAWS's auto
      expect(h.index.sessions.get(appSessionId)).toBeNull();
      expect(h.host.launches).toEqual([]);
      expect(h.events.some((e) => e.name === 'session.intent.changed')).toBe(true);
    });

    it('create defaults the location to the project directory', async () => {
      const project = h.index.projects.add(h.work);
      const { intent } = await h.service.create({ projectId: project.id, location: null });
      expect(intent.location).toEqual({ kind: 'directory', path: h.work });
    });

    // New chat (2026-10-01): an intent with no project chosen has no location until the project row patches one
    describe('a New chat with no project chosen', () => {
      it('is created with no project and no location, and an unknown project is no project', async () => {
        const { intent } = await h.service.create({ projectId: null, location: null });
        expect(intent).toMatchObject({ projectId: null, location: null, trust: 'unanswered', trustKey: null });
        const gone = await h.service.create({ projectId: 'not-a-project' as never, location: null });
        expect(gone.intent).toMatchObject({ projectId: null, location: null });
      });

      it('refuses a start with "Choose a project first", hands the message back, and creates nothing', async () => {
        const { appSessionId: id } = await h.service.create({ projectId: null, location: null });
        const outcome = await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
        expect(outcome).toEqual({ status: 'invalid', appSessionId: id, field: 'location', message: 'Choose a project first' });
        expect(intentFile(h, id)).toMatchObject({ message: null, location: null, trust: 'unanswered', trustKey: null });
        expect(h.host.launches).toEqual([]);
        expect(h.index.sessions.get(id)).toBeNull();
      });

      it('takes a project alone: its directory becomes the location; another project moves it there and resets the trust decision', async () => {
        const first = h.index.projects.add(h.work);
        const second = h.index.projects.add(h.dir('second'));
        const { appSessionId: id } = await h.service.create({ projectId: null, location: null });
        expect(await h.service.patch(id, { projectId: first.id })).toMatchObject({ projectId: first.id, location: { kind: 'directory', path: h.work } });
        expect(await h.service.patch(id, { trust: 'accepted' })).toMatchObject({ trust: 'accepted', trustKey: h.work });
        expect(await h.service.patch(id, { projectId: second.id })).toMatchObject({ projectId: second.id, location: { kind: 'directory', path: second.directory }, trust: 'unanswered', trustKey: null });
      });

      it('"Don\'t work in a project" (null) awaits a folder of its own, which no caller can name; an unknown project is refused naming the field', async () => {
        const project = h.index.projects.add(h.work);
        const { appSessionId: id } = await h.service.create({ projectId: project.id, location: null });
        expect(await h.service.patch(id, { projectId: null })).toMatchObject({ projectId: null, location: { kind: 'directory', path: join(h.home, 'MAWS', '.new-chat') } });
        for (const location of [{ kind: 'directory' as const, path: join(h.home, 'MAWS', '.new-chat') }]) {
          await expect(h.service.patch(id, { location })).rejects.toMatchObject({ reason: 'invalid', field: 'location' });
          await expect(h.service.create({ projectId: null, location })).rejects.toMatchObject({ reason: 'invalid', field: 'location' });
        }
        await expect(h.service.patch(id, { projectId: 'not-a-project' as never })).rejects.toMatchObject({ reason: 'invalid', field: 'projectId' });
      });

      it('takes a project with a location (the Worktree checkbox), checked as any location is', async () => {
        const project = h.index.projects.add(h.work);
        const { appSessionId: id } = await h.service.create({ projectId: null, location: null });
        await expect(h.service.patch(id, { projectId: project.id, location: { kind: 'directory', path: join(h.root, 'missing') } })).rejects.toMatchObject({ reason: 'invalid', field: 'location' });
        expect(intentFile(h, id)).toMatchObject({ projectId: null, location: null });
        const other = h.dir('other');
        expect(await h.service.patch(id, { projectId: project.id, location: { kind: 'directory', path: other } })).toMatchObject({ projectId: project.id, location: { kind: 'directory', path: other } });
      });
    });

    it('patch checks the location and additional directories and refuses each with the field named', async () => {
      const id = await create();
      await expect(h.service.patch(id, { location: { kind: 'directory', path: join(h.root, 'missing') } })).rejects.toMatchObject({ reason: 'invalid', field: 'location' });
      await expect(h.service.patch(id, { additionalDirectories: [join(h.root, 'missing')] })).rejects.toMatchObject({ reason: 'invalid', field: 'additionalDirectories' });
      await expect(h.service.patch(id, { additionalDirectories: [h.work] })).rejects.toThrow('is the session directory');
      const other = h.dir('other');
      await expect(h.service.patch(id, { additionalDirectories: [other, other] })).rejects.toThrow('listed twice');
      const patched = await h.service.patch(id, { additionalDirectories: [other], model: 'sonnet', draft: DRAFT });
      expect(patched).toMatchObject({ additionalDirectories: [other], model: 'sonnet', draft: DRAFT });
    });

    it('patch binds a trust decision to the key it answered', async () => {
      const id = await create();
      expect(await h.service.patch(id, { trust: 'accepted' })).toMatchObject({ trust: 'accepted', trustKey: h.work });
      const other = h.dir('other');
      expect(await h.service.patch(id, { location: { kind: 'directory', path: other } })).toMatchObject({ trust: 'unanswered', trustKey: null });
    });

    // A's bootstrap recorded trust, the launch failed; the decision is reset, the location moves to B, B is accepted:
    // B's bootstrap must still run (a recorded A never stands for B)
    it('a decision reset to unanswered forgets the recorded trust, so accepting another key runs its bootstrap', async () => {
      const id = await create();
      h.host.script = (spec) => (spec.appSessionId === id ? { answer: { refused: 'binary_missing', message: 'no engine binary' } } : {});
      await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
      expect(await h.settled(id)).toMatchObject({ phase: 'failed' });
      expect(intentFile(h, id)!.progress.trustRecorded).toBe(true);
      expect(await h.service.patch(id, { trust: 'unanswered' })).toMatchObject({ trust: 'unanswered', trustKey: null, progress: { trustRecorded: false } });
      const other = h.dir('other');
      await h.service.patch(id, { location: { kind: 'directory', path: other } });
      h.host.script = () => ({});
      const before = h.host.launches.length;
      await h.service.startSession(id, { message: null, options: { trust: 'accepted' } });
      expect(await h.settled(id, 2)).toMatchObject({ phase: 'ready' });
      const launched = h.host.launches.slice(before);
      expect(launched.map((l) => l.appSessionId === id)).toEqual([false, true]); // B's bootstrap, then the real launch
      expect(launched[0]).toMatchObject({ cwd: other, trust: { accepted: true, directory: other } });
    });
  });

  describe('session service setup table', () => {
    it('answers needs_trust for an unanswered decision on an untrusted key, creates nothing, and keeps the message', async () => {
      const id = await create();
      const outcome = await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
      expect(outcome).toMatchObject({ status: 'needs_trust', appSessionId: id, trust: { trustKey: h.work, trusted: false } });
      expect(h.host.launches).toEqual([]);
      expect(h.index.sessions.get(id)).toBeNull();
      expect(intentFile(h, id)?.message).toEqual(OK_MESSAGE);
    });

    it('declined launches once, unattested, under the intent id with the pin; the message goes once at ready; the intent goes after the handoff', async () => {
      const id = await create();
      await h.service.patch(id, { draft: DRAFT });
      expect(await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'declined' } })).toEqual({ status: 'starting', appSessionId: id });
      const pin = intentFile(h, id)!.progress.engineSessionId;
      expect(pin).not.toBeNull();
      expect(await h.settled(id)).toMatchObject({ phase: 'ready', outcome: { kind: 'ready', engineSessionId: pin, firstTurn: 'sent' } });
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.launches[0]).toMatchObject({ appSessionId: id, sessionId: pin, trust: null, resume: null, inheritGrantsFrom: null, cwd: h.work });
      expect(h.host.calledWith('session.send')).toEqual([{ appSessionId: id, content: 'Reply OK' }]);
      expect(intentFile(h, id)).toBeNull();
      const record = h.index.sessions.get(id)!;
      expect(record).toMatchObject({ appId: id, engineSessionId: pin, directory: h.work });
      expect(h.setupEvents(id).map((e) => e.phase)).toEqual(['launching', 'ready']);
      expect(h.events.filter((e) => e.name === 'session.intent.changed').at(-1)?.payload).toEqual({ appSessionId: id, intent: null });
      expect(await h.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'already_live', appSessionId: id });
    });

    it('accepted runs the trust bootstrap under an id of its own, recorded before its launch, forgotten at release; then the real launch attests', async () => {
      const id = await create();
      let noted: SetupIntent['progress']['bootstrap'] = null;
      let tableDuringBootstrap: string[] = [];
      h.host.script = (spec) => {
        if (spec.appSessionId === id) return {};
        noted = intentFile(h, id)!.progress.bootstrap;
        return { onReady: () => void (tableDuringBootstrap = [...h.host.table.values()].map((s) => s.cwd)) };
      };
      await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
      expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
      const [bootstrap, real] = h.host.launches;
      expect(bootstrap).toMatchObject({ trust: { accepted: true, directory: h.work }, sessionId: null, resume: null, model: null, permissionMode: null });
      expect(bootstrap!.appSessionId).not.toBe(id);
      expect(noted).toMatchObject({ appSessionId: bootstrap!.appSessionId });
      expect(h.host.forgotten).toContain(bootstrap!.appSessionId);
      expect(h.host.calledWith('session.stop')).toContainEqual({ appSessionId: bootstrap!.appSessionId, reason: 'stop' });
      expect(real).toMatchObject({ appSessionId: id, trust: { accepted: true, directory: h.work }, sessionId: intentFile(h, id)?.progress.engineSessionId ?? expect.any(String) });
      expect(h.setupEvents(id).filter((e) => e.phase === 'trusting').map((e) => e.detail)).toEqual([
        `Trusting ${h.work}`,
        expect.stringMatching(new RegExp(`^Trust recorded for ${h.work} \\(bootstrap [0-9a-f-]{36}\\)$`)),
      ]);
      // the index never heard of the bootstrap; the process table knew its cwd
      expect(h.index.sessions.get(bootstrap!.appSessionId as AppSessionId)).toBeNull();
      expect(h.index.sessions.list().map((r) => r.appId)).toEqual([id]);
      expect(tableDuringBootstrap).toContain(h.work);
    });

    it('fails with the intent retained when the bootstrap does not record trust', async () => {
      const id = await create();
      h.host.script = (spec) => (spec.appSessionId !== id ? { recorded: false } : {});
      await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
      expect(await h.settled(id)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: `the engine did not record trust for ${h.work}` } });
      expect(h.host.launches).toHaveLength(1);
      expect(intentFile(h, id)).toMatchObject({ message: OK_MESSAGE, progress: { bootstrap: null, trustRecorded: false, lastFailure: { phase: 'trusting' } } });
    });

    it('fails and keeps the bootstrap id noted when its stop is not confirmed', async () => {
      const id = await create();
      h.host.stopExits = false;
      await h.service.startSession(id, { message: null, options: { trust: 'accepted' } });
      expect(await h.settled(id)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: expect.stringContaining('did not stop') } });
      expect(intentFile(h, id)!.progress.bootstrap).toMatchObject({ appSessionId: h.host.launches[0]!.appSessionId });
    });

    it('the home directory attests per launch with no bootstrap and succeeds though the engine records nothing', async () => {
      const id = await create(h.home);
      h.host.script = () => ({ recorded: false });
      await h.service.startSession(id, { message: null, options: { trust: 'accepted' } });
      expect(await h.settled(id)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.launches[0]).toMatchObject({ appSessionId: id, trust: { accepted: true, directory: h.home } });
      expect(h.setupEvents(id).some((e) => e.phase === 'trusting')).toBe(false);
    });

    it('a trusted key needs no card and attests nothing', async () => {
      h.trustDirectory(h.work);
      const id = await create();
      await h.service.startSession(id, { message: null, options: {} });
      await h.settled(id);
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.launches[0]!.trust).toBeNull();
    });

    it('answers relay_unreachable before creating anything, keeps the message, and the continuation runs direct with it once', async () => {
      h.trustDirectory(h.work);
      const id = await create();
      h.host.relay = DOWN_RELAY;
      expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'relay_unreachable', health: { ok: false } });
      expect(h.host.launches).toEqual([]);
      expect(intentFile(h, id)?.message).toEqual(OK_MESSAGE);
      expect(await h.service.startSession(id, { message: null, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
      await h.settled(id);
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.launches[0]!.gateway).toBe('direct');
      expect(h.host.calledWith('session.send')).toHaveLength(1);
    });

    it("falls back to direct for a Claude model when settings say so, with the session's notice", async () => {
      h.dispose();
      h = await new SessionHarness({ settings: () => ({ gateway: { defaultRoute: 'gateway', relayUnreachable: 'direct' }, engine: { subagentModel: null, mcpServers: [], launchProfile: userScopeProfile() }, permissions: { autoFallback: 'acceptEdits' }, mawsTools: FULL_MAWS_TOOL_SET }) }).start();
      h.trustDirectory(h.work);
      h.host.relay = DOWN_RELAY;
      const id = await create();
      expect(await h.service.startSession(id, { message: null, options: {} })).toMatchObject({ status: 'starting' });
      await h.settled(id);
      expect(h.host.launches[0]!.gateway).toBe('direct');
      const notices = h.events.filter((e) => e.name === 'session.eventBatch');
      expect(JSON.stringify(notices)).toContain('relay:direct_fallback');
      for (const notice of notices) expect(validateEventPayload('session.eventBatch', notice.payload).ok).toBe(true); // what main's emit sends
      // a gateway model cannot be served direct: the relay card, as under `ask`
      const gatewayModel = await create();
      await h.service.patch(gatewayModel, { model: 'claude/astra' });
      expect(await h.service.startSession(gatewayModel, { message: null, options: {} })).toMatchObject({ status: 'relay_unreachable' });
    });

    // Debt wave 4: a relay alias on the direct route is refused before any card or launch, naming the model and route
    it('refuses a gateway model on the direct route before any card or launch, and hands the message back', async () => {
      const id = await create(h.dir('untrusted-direct')); // an untrusted folder: the refusal comes before the trust card
      await h.service.patch(id, { gateway: 'direct', model: 'claude/astra', draft: DRAFT });
      const refused = await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
      expect(refused).toEqual({ status: 'invalid', appSessionId: id, field: 'model', message: directRouteRefusal('claude/astra') });
      expect(directRouteRefusal('claude/astra')).toMatch(/^claude\/astra is a gateway model, which the Direct route cannot serve/);
      expect(intentFile(h, id)).toMatchObject({ message: null, draft: DRAFT });
      // the route given as the start's option counts as the intent's: the relay card's Run direct on an alias
      const viaOption = await create();
      await h.service.patch(viaOption, { model: 'claude/astra' });
      expect(await h.service.startSession(viaOption, { message: OK_MESSAGE, options: { gateway: 'direct' } })).toMatchObject({ status: 'invalid', field: 'model' });
      // a Claude model on the direct route, and the alias on the gateway, pass
      h.trustDirectory(h.work);
      await h.service.patch(viaOption, { model: 'sonnet' });
      expect(await h.service.startSession(viaOption, { message: null, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
      await h.settled(viaOption);
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.launches[0]).toMatchObject({ gateway: 'direct', model: 'sonnet' });
    });

    it('a launch with no status for the watchdog’s span is stopped and rolled back', async () => {
      h.dispose();
      h = await new SessionHarness({ watchdogMs: 50 }).start();
      h.trustDirectory(h.work);
      h.host.script = () => ({ ready: false });
      const id = await create();
      await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(id)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: 'no answer from the engine host', resources: { record: 'removed' } } });
      expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: id, reason: 'stop' }]);
      expect(intentFile(h, id)?.message).toEqual(OK_MESSAGE);
    });

    it('the index records the launch under the intent id: record, spec, intent and fs.bind name one id', async () => {
      h.trustDirectory(h.work);
      const id = await create();
      await h.service.startSession(id, { message: null, options: {} });
      await h.settled(id);
      const pin = h.host.launches[0]!.sessionId;
      await h.until(() => h.host.calledWith('fs.bind').length > 0);
      expect(h.host.calledWith('fs.bind')).toEqual([{ bindings: [{ sessionId: pin, appSessionId: id }] }]);
      expect(h.index.sessions.get(id)!.engineSessionId).toBe(pin);
    });

    it('maps the engine refusing a --bg holder to held with the short id and its attach command', async () => {
      h.trustDirectory(h.work);
      const id = await create();
      h.host.script = () => ({ exit: { error: 'Error: Session x is running as a background session (e6dcd828). Run `claude attach e6dcd828` to open it' } });
      await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(id)).toMatchObject({
        phase: 'failed',
        outcome: { kind: 'held', holder: { kind: 'background_job', jobId: 'e6dcd828' }, attach: { jobId: 'e6dcd828', command: "'/opt/engine/2.1.283' attach e6dcd828" } },
      });
      expect(h.index.sessions.get(id)).toBeNull(); // rolled back
      expect(intentFile(h, id)?.message).toEqual(OK_MESSAGE);
    });
  });

  describe('hand-back on rejection and release', () => {
    it('a rejected guard clears the message and leaves the draft; release does the same on request and refuses while starting', async () => {
      const id = await create();
      await h.service.patch(id, { draft: DRAFT, additionalDirectories: [h.dir('extra')] });
      h.trustDirectory(h.work);
      // the extra directory disappears: the start is rejected, the editor keeps its text
      rmSync(join(h.root, 'extra'), { recursive: true });
      expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'invalid', field: 'additionalDirectories' });
      expect(intentFile(h, id)).toMatchObject({ message: null, draft: DRAFT });
      await h.service.patch(id, { additionalDirectories: [] });
      const missing = await create(h.dir('gone'));
      rmSync(join(h.root, 'gone'), { recursive: true });
      expect(await h.service.startSession(missing, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'missing_directory', directory: join(h.root, 'gone') });
      expect(intentFile(h, missing)?.message).toBeNull();
      // release: needs_trust keeps the message; the hand-back clears it
      const untrusted = await create(h.dir('untrusted'));
      await h.service.startSession(untrusted, { message: OK_MESSAGE, options: {} });
      expect(intentFile(h, untrusted)?.message).toEqual(OK_MESSAGE);
      expect((await h.service.release(untrusted))?.message).toBeNull();
      // while a start is in flight: refused, naming why
      h.host.script = () => ({ ready: false });
      await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
      const inFlight = { reason: 'starting', message: `starting: a start is in flight for ${id}` };
      await expect(h.service.release(id)).rejects.toMatchObject(inFlight);
      await expect(h.service.patch(id, { model: 'opus' })).rejects.toMatchObject(inFlight);
      await expect(h.service.startSession(id, { message: null, options: {} })).rejects.toMatchObject(inFlight);
    });

    it('a guard that cannot answer hands the message back before its error propagates', async () => {
      h.trustDirectory(h.work);
      const id = await create();
      await h.service.patch(id, { draft: DRAFT });
      h.host.relayError = 'relay check failed: EPIPE';
      await expect(h.service.startSession(id, { message: OK_MESSAGE, options: {} })).rejects.toThrow('relay check failed: EPIPE');
      expect(intentFile(h, id)).toMatchObject({ message: null, draft: DRAFT });
      expect(h.events.filter((e) => e.name === 'session.intent.changed').at(-1)?.payload).toMatchObject({ appSessionId: id, intent: { message: null } });
      expect(h.host.launches).toEqual([]);
    });

    it('discard removes the intent and forgets its journal when no record stands on it', async () => {
      const id = await create();
      expect(await h.service.discard(id)).toEqual({ leftover: null });
      expect(intentFile(h, id)).toBeNull();
      expect(h.host.forgotten).toEqual([id]);
      expect(await h.service.discard(id)).toEqual({ leftover: null });
    });
  });

  describe('start guards (a record: resume)', () => {
    const SID = sessionIdFor(0xabc);
    const recordAt = (dir: string, sessionId: SessionId = SID) => h.index.sessions.upsertFromSummary(summary({ sessionId, directory: dir })).record;

    it('answers archived, already_live, held, missing_directory, needs_trust in that precedence', async () => {
      const record = recordAt(h.work);
      h.index.sessions.update(record.appId, { archived: true });
      h.host.reserve(record.appId, { cwd: h.work });
      h.host.hold(SID, { kind: 'terminal', pid: 42 }, h.work);
      const start = () => h.service.startSession(record.appId, { message: null, options: {} });
      expect(await start()).toMatchObject({ status: 'archived' });
      h.index.sessions.update(record.appId, { archived: false });
      expect(await start()).toMatchObject({ status: 'already_live' });
      h.host.table.clear();
      expect(h.index.sessions.get(record.appId)!.holder).toEqual({ kind: 'none' }); // the projection says none; the fresh read says held
      expect(await start()).toMatchObject({ status: 'held', holder: { kind: 'terminal', pid: 42 }, attach: null });
      h.host.disk.registry.length = 0;
      h.host.hold(SID, { kind: 'background_job', pid: 43, jobId: 'abcd1234' }, h.work);
      expect(await start()).toMatchObject({ status: 'held', attach: { jobId: 'abcd1234', command: "'/opt/engine/2.1.283' attach abcd1234" } });
      h.host.disk.registry.length = 0;
      const gone = recordAt(h.dir('gone'), sessionIdFor(0xabd));
      rmSync(join(h.root, 'gone'), { recursive: true });
      expect(await h.service.startSession(gone.appId, { message: null, options: {} })).toMatchObject({ status: 'missing_directory' });
      expect(await start()).toMatchObject({ status: 'needs_trust', trust: { trustKey: h.work } });
      expect(h.host.launches).toEqual([]);
    });

    it('refuses the guarded start with the registry’s own message when the registry cannot be read, and keeps no message', async () => {
      const record = recordAt(h.work);
      h.host.registryError = 'holder registry unreadable: EACCES';
      await expect(h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).rejects.toThrow('holder registry unreadable: EACCES');
      h.host.registryError = null;
      await h.service.startSession(record.appId, { message: null, options: { trust: 'declined' } });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.calledWith('session.send')).toEqual([]);
    });

    it('a resume’s message retained behind the trust card is handed back by release, and the next plain resume sends nothing', async () => {
      const record = recordAt(h.work);
      expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
      expect(await h.service.release(record.appId)).toBeNull();
      await h.service.startSession(record.appId, { message: null, options: { trust: 'declined' } });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.calledWith('session.send')).toEqual([]);
      // a record's id holding no retained message (Cancel on the card of a resume sent without one) releases nothing
      expect(await h.service.release(record.appId)).toBeNull();
      // an id with neither an intent nor a record
      await expect(h.service.release('99999999-9999-4999-8999-999999999999' as AppSessionId)).rejects.toMatchObject({ reason: 'unknown_intent' });
    });

    // M5, acceptance item 13: the registry had no record yet when the guards read it, so the resume launched; the engine
    // refuses a second writer to a `--bg` session, and that refusal is the same `held` a fresh read would have answered
    it('a resume the engine refuses for a background job the fresh read missed fails held with the attach command; the record stays', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.script = () => ({ exit: { error: 'Error: Session x is running as a background session (e6dcd828). Run `claude attach e6dcd828` to open it' } });
      expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'starting' });
      expect(await h.settled(record.appId)).toEqual({
        appSessionId: record.appId,
        phase: 'failed',
        detail: null,
        outcome: { kind: 'held', holder: { kind: 'background_job', pid: null, jobId: 'e6dcd828' }, attach: { jobId: 'e6dcd828', command: "'/opt/engine/2.1.283' attach e6dcd828" } },
      });
      expect(h.host.launches).toHaveLength(1);
      expect(h.host.calledWith('session.send'), 'the message never reached the engine').toEqual([]);
      expect(h.index.sessions.get(record.appId)).toMatchObject({ appId: record.appId, engineSessionId: SID, archived: false });
      // the failure handed the message back (the renderer returns it to the editor): a later plain Resume sends nothing
      h.host.script = () => ({});
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId, 2)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.calledWith('session.send')).toEqual([]);
    });

    it('a resume that fails with an error hands its message back, and one C3 answers relay_unreachable keeps it for the card', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.script = () => ({ exit: { error: 'the model is not available' } });
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error' } });
      h.host.script = () => ({});
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId, 2)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.calledWith('session.send'), 'the failed resume took its message back').toEqual([]);
      h.host.exitNow(record.appId);
      // the relay card's continuation still sends the message given with the resume it docked for
      h.host.script = () => ({ answer: { relay: DOWN_RELAY } });
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(record.appId, 3)).toMatchObject({ phase: 'failed', outcome: { kind: 'relay_unreachable' } });
      h.host.script = () => ({});
      await h.service.startSession(record.appId, { message: null, options: { gateway: 'direct' } });
      expect(await h.settled(record.appId, 4)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
      expect(h.host.calledWith('session.send')).toEqual([{ appSessionId: record.appId, content: 'Reply OK' }]);
    });

    // C3 corrective (2026-09-30 ledger): C4's follower, restarted by a read between the handover and the launch, replays
    // the exited transcript and synthesises `process.exited` (seq null) when its last turn never ended
    it('a transcript-synthesised exit arriving during the launch is not the launch’s exit: the resume reaches ready and nothing is stopped', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.script = (spec) => {
        const synthetic = { id: `session:${SID}:exited`, sessionId: SID, at: '2026-09-30T00:00:00.000Z', seq: null, agentId: null, parentToolUseId: null, kind: 'process.exited', code: null, signal: null, reason: 'unknown', lostAttentionCount: 0, budget: null };
        h.host.emitEvent('session.eventBatch', { appSessionId: spec.appSessionId, events: [synthetic as never] });
        return {};
      };
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready' });
      expect(h.host.calledWith('session.stop')).toEqual([]);
    });

    // C3 corrective: one visible retry for an engine that wrote nothing (`no_output`), never chained, and for nothing else
    it('a resume whose engine wrote nothing launches once more, with the retry marked on the spec, and reaches ready without a failure', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      let n = 0;
      h.host.script = (spec) => {
        n += 1;
        if (n === 1) return { exit: { error: NO_OUTPUT_TEXT, code: 'no_output' } };
        // the replaced launch's last status arriving after the retry began (seen live): not the retry's exit
        const replaced = h.host.table.get(spec.appSessionId)!;
        setTimeout(() => h.host.emitEvent('session.status', { appSessionId: spec.appSessionId, status: replaced }), 0);
        return {};
      };
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
      expect(h.host.launches.map((l) => l.retry)).toEqual([undefined, { attempt: 2, maxAttempts: 2, reason: RETRY_REASON }]);
      expect(h.host.launches[1]).toMatchObject({ ...h.host.launches[0], retry: { attempt: 2 } });
      expect(h.host.calledWith('session.stop'), 'the silent process exited on its own; nothing to stop').toEqual([]);
      expect(h.host.calledWith('session.send')).toEqual([{ appSessionId: record.appId, content: 'Reply OK' }]);
      expect(h.setupEvents(record.appId).map((e) => [e.phase, e.detail])).toEqual([['launching', 'Starting'], ['launching', RETRY_DETAIL], ['ready', null]]);
    });

    it('a retry that also writes nothing fails for good with its reason and the message handed back; any other exit is not retried', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.script = () => ({ exit: { error: NO_OUTPUT_TEXT, code: 'no_output' } });
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: `the engine exited before it was ready: ${NO_OUTPUT_TEXT}` } });
      expect(h.host.launches).toHaveLength(2);
      expect(h.host.calledWith('session.send')).toEqual([]);
      h.host.script = () => ({ exit: { error: 'initialize unanswered after 120 s', code: 'timeout' } });
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId, 2)).toMatchObject({ phase: 'failed' });
      expect(h.host.launches).toHaveLength(3);
    });

    it('a resume that fails after ready stops its process before telling the failure', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.send = 'refuse';
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: 'send refused', resources: { record: 'kept' } } });
      expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: record.appId, reason: 'stop' }]);
      expect(h.host.table.get(record.appId)!.process).toBe('exited');
    });

    it('resumes with resume.fork false, the record’s directories and model, attesting the key; unfollows once before the launch', async () => {
      const extra = h.dir('extra');
      // a session MAWS launched with an additional directory (`--add-dir` is not persisted by the engine: the record is)
      const created = h.index.sessions.createForLaunch({
        directory: h.work, additionalDirectories: [extra], worktree: null, model: { requested: 'opus', resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null },
      });
      if (!created.ok) throw new Error('no record');
      const record = h.index.sessions.bindEngineId(created.record.appId, SID);
      h.host.script = () => ({});
      expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: { trust: 'accepted' } })).toMatchObject({ status: 'starting' });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
      const real = h.host.launches.find((l) => l.appSessionId === record.appId)!;
      expect(real).toMatchObject({ resume: { sessionId: SID, fork: false }, sessionId: null, model: 'opus', cwd: h.work, additionalDirectories: [extra], trust: { accepted: true, directory: h.work }, inheritGrantsFrom: null });
      const bootstrap = h.host.launches.find((l) => l.appSessionId !== record.appId)!;
      expect(bootstrap.resume).toBeNull();
      const order = () => h.host.calls.map((c) => c.name).filter((n) => n === 'fs.unfollow' || n === 'session.launch');
      // the bootstrap, the handover, the resume, then the index source's own unfollow at the tick after the resume's
      // first status (a follow a read restarted between the handover and the launch stops there too; debt wave 3), which
      // keeps the session's history follow (ticket 1176, IX-36)
      await expect.poll(order).toEqual(['session.launch', 'fs.unfollow', 'session.launch', 'fs.unfollow']);
      expect(h.host.calledWith('fs.unfollow')).toEqual([{ appSessionId: record.appId, agentId: null }, { appSessionId: record.appId, agentId: null, keep: 'history' }]);
      // the bootstrap touched nothing of the conversation's record
      expect(h.index.sessions.get(record.appId)).toMatchObject({ engineSessionId: SID, model: { requested: 'opus' } });
      expect(readdirSync(join(h.userData, 'sessions', 'bootstraps'))).toEqual([]);
    });

    it('a record with no engine id resumes as a fresh pinned session with no unfollow', async () => {
      h.trustDirectory(h.work);
      const created = h.index.sessions.createForLaunch({
        directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null },
      });
      if (!created.ok) throw new Error('no record');
      await h.service.startSession(created.record.appId, { message: null, options: {} });
      await h.settled(created.record.appId);
      expect(h.host.launches[0]).toMatchObject({ resume: null, sessionId: null });
      expect(h.host.calledWith('fs.unfollow')).toEqual([]);
    });

    it('a resume’s bootstrap never touches the record, even when the app quits between the bootstrap and the real launch', async () => {
      const record = recordAt(h.work);
      h.index.transaction(() => h.index.sessions.applyEngineStatus(record.appId, { model: { requested: 'opus', resolved: 'claude-opus' }, effort: 'high', permissionMode: { requested: 'plan', effective: 'plan', refusal: null } }));
      const before = h.index.sessions.get(record.appId)!;
      h.host.launchHangs = (spec) => spec.appSessionId === record.appId; // the app dies at the real launch
      await h.service.startSession(record.appId, { message: null, options: { trust: 'accepted' } });
      await h.until(() => h.host.forgotten.length === 1);
      await h.restart();
      const after = h.index.sessions.get(record.appId)!;
      for (const key of ['engineSessionId', 'model', 'effort', 'permissionMode', 'directory'] as const) expect(after[key]).toEqual(before[key]);
      expect(readdirSync(join(h.userData, 'sessions', 'bootstraps'))).toEqual([]);
    });

    // the bootstrap takes seconds: a terminal that resumed the conversation meanwhile is found before MAWS launches
    it('rechecks the holder after a resume’s trust bootstrap and fails held, launching nothing more, with the message handed back', async () => {
      const record = recordAt(h.work);
      h.host.script = (spec) => ({
        onReady: () => {
          if (spec.appSessionId !== record.appId) h.host.hold(SID, { kind: 'terminal', pid: 77 }, h.work); // during the bootstrap
        },
      });
      await h.service.startSession(record.appId, { message: OK_MESSAGE, options: { trust: 'accepted' } });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'held', holder: { kind: 'terminal', pid: 77 }, attach: null } });
      expect(h.host.launches.map((l) => l.appSessionId === record.appId)).toEqual([false]); // the bootstrap only
      expect(h.host.calledWith('fs.unfollow')).toEqual([]);
      expect(h.host.calledWith('session.send')).toEqual([]);
      h.host.disk.registry.length = 0; // the terminal quit
      h.trustDirectory(h.work);
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId, 2)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(h.host.calledWith('session.send')).toEqual([]);
    });

    it('a failed unfollow fails the resume before anything launches', async () => {
      h.trustDirectory(h.work);
      const record = recordAt(h.work);
      h.host.unfollowError = 'unknown app session';
      await h.service.startSession(record.appId, { message: null, options: {} });
      expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: expect.stringContaining('unknown app session') } });
      expect(h.host.launches).toEqual([]);
    });
  });

  describe('fork without a copy', () => {
    const SID = sessionIdFor(0xf0);
    const source = () => {
      h.trustDirectory(h.work);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work, customTitle: 'Plan' })).record;
      h.writeTranscript(h.work, SID);
      return record;
    };
    const projectFiles = () => readdirSync(join(h.trust.configHome, 'projects'), { recursive: true }).map(String).sort();

    it('forks in place with a pinned id, the source’s grants and no file copied, then renames it after the source', async () => {
      const src = source();
      const before = projectFiles();
      const outcome = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      expect(outcome).toMatchObject({ status: 'starting' });
      const forkId = outcome.appSessionId;
      expect(forkId).not.toBe(src.appId);
      expect(await h.settled(forkId)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'none' } });
      expect(projectFiles()).toEqual(before);
      const spec = h.host.launches[0]!;
      expect(spec).toMatchObject({ appSessionId: forkId, cwd: h.work, resume: { sessionId: SID, fork: true }, inheritGrantsFrom: src.appId });
      expect(spec.sessionId).not.toBeNull();
      expect(spec.sessionId).not.toBe(SID);
      expect(h.index.sessions.get(forkId)!.engineSessionId).toBe(spec.sessionId);
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: forkId, title: 'Plan (fork)' }]);
      expect(h.index.sessions.get(src.appId)!.engineSessionId).toBe(SID);
      expect(intentFile(h, forkId)).toBeNull(); // the intent went at ready
    });

    it('refuses busy while the source has a turn open, and no_engine_session for a record without an id', async () => {
      const src = source();
      h.host.reserve(src.appId, { cwd: h.work, turn: { id: 'x', origin: 'human', startedAt: '', acceptedAt: null, userMessageUuids: [] } as never });
      expect(await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).toMatchObject({ status: 'refused', reason: 'busy' });
      h.index.sessions.unbindEngineId(src.appId);
      expect(await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).toMatchObject({ status: 'refused', reason: 'no_engine_session' });
      expect(h.host.launches).toEqual([]);
    });

    // a fork its own start rejects (or whose guard throws) opens no tab, so its intent must not outlive the answer
    it('a fork whose start is rejected or throws leaves no intent behind, and says so', async () => {
      const src = source();
      const forkIntentIds = () => readdirSync(join(h.userData, 'sessions', 'intents')).filter((f) => f.endsWith('.json'));
      const dropped = () => h.events.filter((e) => e.name === 'session.intent.changed' && (e.payload as { intent: unknown }).intent === null).map((e) => (e.payload as { appSessionId: string }).appSessionId);
      rmSync(h.work, { recursive: true }); // the source's directory is gone: the fork's guard answers missing_directory
      const missing = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo: null });
      expect(missing).toMatchObject({ status: 'missing_directory' });
      expect(forkIntentIds()).toEqual([]);
      expect(await h.service.listIntents()).toEqual([]);
      expect(dropped()).toEqual([missing.appSessionId]);
      mkdirSync(h.work);
      h.host.relayError = 'relay check failed'; // a guard that cannot answer throws
      await expect(h.service.fork(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo: null })).rejects.toThrow('relay check failed');
      expect(forkIntentIds()).toEqual([]);
      expect(await h.service.listIntents()).toEqual([]);
      expect(dropped()).toHaveLength(2);
      expect(h.host.launches).toEqual([]);
    });

    it('rewinds first when asked, and rolls back without touching the source when the rewind is refused', async () => {
      const src = source();
      const rewindTo = 'u-1' as never;
      const ok = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo });
      await h.settled(ok.appSessionId);
      const calls = h.host.calls.map((c) => c.name);
      expect(calls.indexOf('session.rewind')).toBeLessThan(calls.indexOf('session.send'));
      h.host.rewound = false;
      const refused = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo });
      expect(await h.settled(refused.appSessionId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', resources: { record: 'removed', transcript: 'none' } } });
      expect(h.index.sessions.get(refused.appSessionId)).toBeNull();
      expect(h.index.sessions.get(src.appId)).toMatchObject({ engineSessionId: SID, archived: false });
      expect(intentFile(h, refused.appSessionId)).toMatchObject({ kind: 'fork', message: OK_MESSAGE });
    });

    it('on relay_unreachable from C3 the retry re-runs the same fork with only the gateway changed and sends once', async () => {
      const src = source();
      let first = true;
      h.host.script = () => {
        if (first) {
          first = false;
          return { answer: { relay: DOWN_RELAY } };
        }
        return {};
      };
      const outcome = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo: null });
      expect(await h.settled(outcome.appSessionId)).toMatchObject({ phase: 'failed', outcome: { kind: 'relay_unreachable' } });
      expect(h.index.sessions.get(outcome.appSessionId)).toBeNull();
      await h.service.startSession(outcome.appSessionId, { message: null, options: { gateway: 'direct' } });
      await h.settled(outcome.appSessionId, 2);
      const [a, b] = h.host.launches;
      expect(b).toMatchObject({ ...a, gateway: 'direct' });
      expect(h.host.calledWith('session.send')).toHaveLength(1);
    });
  });

  // The UX wave (U9, M2; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M2's Decisions): a fork another
  // machine asked for (`session.fork` under an operation's claim), composed here and answered once its setup reached
  // `launching`, so its record exists when the asking device opens its tab; held to the machine's ceiling, read when the
  // fork is allocated, on the record it copies its mode from. A fork made in this machine's own window is not held to it.
  describe('a fork from another machine', () => {
    const SID = sessionIdFor(0xf9);
    const refused = new Set<string>(); // the modes the machine's ceiling refuses to another machine
    let gate: { reason: string; message: string } | null = null;
    beforeEach(async () => {
      h.dispose();
      refused.clear();
      gate = null;
      h = await new SessionHarness({ aboveCeiling: (mode) => refused.has(mode), launchGate: async () => gate }).start();
    });
    const source = (trusted = true) => {
      if (trusted) h.trustDirectory(h.work);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work, customTitle: 'Plan' })).record;
      h.writeTranscript(h.work, SID);
      return record;
    };
    const intents = () => (existsSync(join(h.userData, 'sessions', 'intents')) ? readdirSync(join(h.userData, 'sessions', 'intents')).filter((f) => f.endsWith('.json')) : []);

    it('answers `starting` once its setup reached `launching`, the record there, without waiting for the engine to be ready', async () => {
      const src = source();
      h.host.launchHangs = true; // the launch never answers: `launching` was told, `ready` never is
      const outcome = await h.service.forkFromAnotherMachine(src.appId, { kind: 'inPlace' }, { message: OK_MESSAGE, rewindTo: null });
      expect(outcome).toMatchObject({ status: 'starting' });
      expect(outcome.appSessionId).not.toBe(src.appId);
      expect(h.index.sessions.get(outcome.appSessionId)).toMatchObject({ appId: outcome.appSessionId, directory: h.work, permissionMode: src.permissionMode });
      expect(h.index.sessions.get(outcome.appSessionId)!.launchedBy).toBeUndefined();
      expect(h.setupEvents(outcome.appSessionId).map((e) => e.phase)).not.toContain('ready');
    });

    it('drops its intent for any guard outcome but `starting`, the trust card’s included, and answers it as it is', async () => {
      const src = source(false); // an untrusted folder: the start asks for the trust card, which no other machine can draw
      const outcome = await h.service.forkFromAnotherMachine(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      expect(outcome).toMatchObject({ status: 'needs_trust' });
      expect(intents()).toEqual([]);
      expect(await h.service.listIntents()).toEqual([]);
      expect(h.host.launches).toEqual([]);
    });

    it('fails with the setup’s own sentence when the setup fails before its launch', async () => {
      const src = source();
      gate = { reason: 'engine-unconfigured', message: 'the engine is not configured yet' };
      await expect(h.service.forkFromAnotherMachine(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).rejects.toThrow('engine-unconfigured: the engine is not configured yet');
      expect(h.host.launches).toEqual([]);
    });

    it('is refused `ceiling` with the mode above the machine’s ceiling, before anything is allocated', async () => {
      const src = source();
      h.index.sessions.applyEngineStatus(src.appId, { permissionMode: { requested: 'bypassPermissions', effective: 'bypassPermissions', refusal: null } });
      refused.add('bypassPermissions');
      const forking = h.service.forkFromAnotherMachine(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      await expect(forking).rejects.toBeInstanceOf(CeilingRefused);
      await expect(forking).rejects.toMatchObject({ mode: 'bypassPermissions' });
      expect(intents()).toEqual([]);
      expect(h.events.filter((e) => e.name === 'session.intent.changed')).toEqual([]);
      expect(h.host.launches).toEqual([]);
    });

    it('is refused every mode where the machine gives the service no ceiling to read', async () => {
      h.dispose();
      h = await new SessionHarness().start();
      const src = source();
      await expect(h.service.forkFromAnotherMachine(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).rejects.toMatchObject({ mode: src.permissionMode.requested });
      expect(h.host.launches).toEqual([]);
    });

    it('leaves a fork made in this machine’s own window unheld by the ceiling', async () => {
      const src = source();
      refused.add(src.permissionMode.requested);
      const outcome = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      expect(outcome).toMatchObject({ status: 'starting' });
      expect(await h.settled(outcome.appSessionId)).toMatchObject({ phase: 'ready' });
    });
  });

  describe('archive', () => {
    const SID = sessionIdFor(0xa1);
    it('refuses held, stops only a live session, sets archived and keeps the store file', async () => {
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work })).record;
      h.host.hold(SID, { kind: 'terminal', pid: 9 }, h.work);
      expect(await h.service.archive(record.appId)).toEqual({ status: 'held', holder: { kind: 'terminal', pid: 9 } });
      h.host.disk.registry.length = 0;
      expect(await h.service.archive(record.appId)).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([]);
      h.index.sessions.update(record.appId, { archived: false });
      h.host.reserve(record.appId, { cwd: h.work });
      h.host.disk.stores.add(record.appId);
      expect(await h.service.archive(record.appId)).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: record.appId, reason: 'archive' }]);
      expect(h.index.sessions.get(record.appId)!.archived).toBe(true);
      expect(h.host.disk.stores.has(record.appId)).toBe(true);
    });

    // MAWS #974: an archive or a delete ends sminos's release of the session (`release --end`); a refused one does not
    it('an archive and a delete end the session’s release in sminos; a refusal ends nothing', async () => {
      h.trustDirectory(h.work);
      const kept = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa7), directory: h.work })).record;
      h.host.hold(sessionIdFor(0xa7), { kind: 'terminal', pid: 9 }, h.work);
      expect(await h.service.archive(kept.appId)).toMatchObject({ status: 'held' });
      expect(h.releaseEnded).toEqual([]);
      const archived = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa8), directory: h.work })).record;
      expect(await h.service.archive(archived.appId)).toEqual({ archived: true });
      expect(h.releaseEnded).toEqual([sessionIdFor(0xa8)]);
      const transcript = h.writeTranscript(h.work, sessionIdFor(0xa9));
      const deleted = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa9), directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      expect(await h.service.remove(deleted.appId, false)).toMatchObject({ status: 'deleted' });
      expect(h.releaseEnded).toEqual([sessionIdFor(0xa8), sessionIdFor(0xa9)]);
    });

    // C12 start: a released session's exited row is archived through the host as a live one is, so the host drops the
    // released id with the row; any other exited row is left alone (the store file is kept either way)
    it('archives a session released under the memory budget through the host, and no other exited session', async () => {
      const released = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa4), directory: h.work })).record;
      const stopped = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa5), directory: h.work })).record;
      const idled = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa6), directory: h.work })).record; // E10
      const exit = (reason: 'budget' | 'stop' | 'idle') => ({ code: 0, signal: null, reason, at: '2026-09-29T14:02:00.000Z', release: reason === 'budget' ? { limitKiB: 8_388_608, totalKiB: 9_100_000 } : null });
      h.host.reserve(released.appId, { cwd: h.work, process: 'exited', exit: exit('budget') });
      h.host.reserve(stopped.appId, { cwd: h.work, process: 'exited', exit: exit('stop') });
      h.host.reserve(idled.appId, { cwd: h.work, process: 'exited', exit: exit('idle') }); // E10: the supervisor's idle release
      h.host.disk.stores.add(released.appId);
      expect(await h.service.archive(stopped.appId)).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([]);
      expect(await h.service.archive(released.appId)).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: released.appId, reason: 'archive' }]);
      expect(await h.service.archive(idled.appId)).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: released.appId, reason: 'archive' }, { appSessionId: idled.appId, reason: 'archive' }]);
      expect(h.host.disk.stores.has(released.appId)).toBe(true);
    });
    // C12 end

    // E11's sitting (owner-notes report A): the archive sheet answered `no such column: removed_at` on an index whose v1
    // predates the column. The app's one index, repaired at open, is the one session.archive writes through, whatever
    // version the history reached.
    it.each([3, 4, 5])('archives a record of a pre-amendment index carried to user_version %i', async (version) => {
      h.dispose();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      h = await new SessionHarness({ seedIndex: (path) => preAmendmentIndex(path, [{ appId: 'old', sessionId: SID, archived: 0 }], version) }).start();
      try {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('sessions.removed_at'));
        const appId = 'old' as AppSessionId;
        expect(await h.service.archive(appId)).toEqual({ archived: true });
        expect(h.index.sessions.get(appId)).toMatchObject({ archived: true });
        await h.restart();
        expect(h.index.sessions.get(appId)).toMatchObject({ archived: true });
      } finally {
        warn.mockRestore();
      }
    });

    it('onlyIfIdle archives an idle session and skips, never stops, one that resumed after the snapshot', async () => {
      h.trustDirectory(h.work);
      const idle = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa2), directory: h.work })).record;
      const resumed = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa3), directory: h.work })).record;
      await h.service.startSession(resumed.appId, { message: null, options: {} });
      await h.settled(resumed.appId);
      expect(await h.service.archive(idle.appId, { onlyIfIdle: true })).toEqual({ archived: true });
      expect(await h.service.archive(resumed.appId, { onlyIfIdle: true })).toEqual({ status: 'skipped_live', holder: { kind: 'self' } });
      expect(h.host.calledWith('session.stop')).toEqual([]);
      expect(h.index.sessions.get(resumed.appId)!.archived).toBe(false);
    });

    it('unlessWorking ends a process that only waits with the archive, and stops nothing where the engine host finds work', async () => {
      h.trustDirectory(h.work);
      const { appId } = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xa4), directory: h.work })).record;
      await h.service.startSession(appId, { message: null, options: {} });
      await h.settled(appId);
      const live = h.host.table.get(appId)!;
      h.host.reserve(appId, { ...live, keepAlive: ['background_tasks'] });
      expect(await h.service.archive(appId, { unlessWorking: true })).toEqual({ status: 'skipped_live', holder: { kind: 'self' } });
      expect(h.index.sessions.get(appId)!.archived).toBe(false);
      expect(h.host.table.get(appId)!.process).toBe('ready');
      h.host.reserve(appId, { ...live, keepAlive: [] });
      h.host.stopExits = false; // it may still run: nothing is hidden until its end is known
      expect(await h.service.archive(appId, { unlessWorking: true })).toEqual({ status: 'skipped_live', holder: { kind: 'self' } });
      expect(h.index.sessions.get(appId)!.archived).toBe(false);
      h.host.stopExits = true;
      h.host.reserve(appId, { ...live, keepAlive: [] });
      expect(await h.service.archive(appId, { unlessWorking: true })).toEqual({ archived: true });
      expect(h.host.calledWith('session.stop')).toEqual([1, 2, 3].map(() => ({ appSessionId: appId, reason: 'archive', unlessWorking: true })));
      expect(h.index.sessions.get(appId)!.archived).toBe(true);
    });
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3 "Guards" and phase 1): custody is held for
  // every destructive action, a delete trashes the current transcript alone, and a fork or a side thread made before the
  // successor wrote anything copies the transcript the record describes.
  describe('a continued session', () => {
    const OLD = sessionIdFor(0x940a);
    const NEXT = sessionIdFor(0x940b);
    const CUSTODY = { kind: 'background_job' as const, pid: null, jobId: NEXT.slice(0, 8) };
    const continued = () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.index.sessions.continueSession(OLD, NEXT, 'registry', { holder: CUSTODY });
      return { record, transcript };
    };

    it('archive and delete of a session in custody answer held, and delete asks the fresh read about its engine session alone', async () => {
      const { record } = continued();
      h.host.hold(NEXT, CUSTODY, h.work);
      expect(await h.service.archive(record.appId)).toEqual({ status: 'held', holder: CUSTODY });
      const asked = h.host.calledWith('fs.holders').length;
      expect(await h.service.remove(record.appId, true)).toEqual({ status: 'held', holder: CUSTODY });
      expect(h.host.calledWith('fs.holders').slice(asked)).toEqual([{ sessionIds: [NEXT], directories: null }]);
      expect(h.trashed).toEqual([]);
    });

    it('a move landing while the delete\'s guard is out stops the delete before anything is trashed', async () => {
      // the fresh read finds the old session released and its successor in custody; the index has not re-pointed yet
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.onCall = (name) => {
        if (name !== 'fs.holders' || h.host.continuations.has(OLD)) return;
        h.host.continuations.set(OLD, { successor: NEXT, at: 480 });
        h.host.hold(NEXT, CUSTODY, h.work);
      };
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'held', holder: CUSTODY });
      expect(h.trashed).toEqual([]);
      expect(existsSync(transcript)).toBe(true);
      expect(h.index.sessions.get(record.appId)).not.toBeNull();
    });

    it('and when the index re-points the record meanwhile, the delete asks about the successor afresh', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.onCall = (name) => {
        if (name !== 'fs.holders' || h.host.continuations.has(OLD)) return;
        h.host.continuations.set(OLD, { successor: NEXT, at: 480 });
        h.host.hold(NEXT, CUSTODY, h.work);
        h.index.sessions.continueSession(OLD, NEXT, 'registry', { holder: CUSTODY });
      };
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'held', holder: CUSTODY });
      expect(h.host.calledWith('fs.holders').at(-1)).toEqual({ sessionIds: [NEXT], directories: null });
      expect(h.trashed).toEqual([]);
      expect(existsSync(transcript)).toBe(true);
    });

    it('in the measured ← order (the park and the job first, X\'s row later), Y\'s custody from the parked X refuses delete and archive', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.hold(NEXT, CUSTODY, h.work, null, OLD); // X's file names nobody yet
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'held', holder: CUSTODY });
      expect(await h.service.archive(record.appId)).toEqual({ status: 'held', holder: CUSTODY });
      expect(h.trashed).toEqual([]);
      expect(existsSync(transcript)).toBe(true);
    });

    it('a transcript that cannot be read refuses the delete, and one the host says is missing does not', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.continuations.set(OLD, 'unreadable');
      expect(await h.service.remove(record.appId, false)).toMatchObject({ status: 'stop_unconfirmed' });
      expect(h.trashed).toEqual([]);
      h.host.continuations.set(OLD, 'missing');
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'deleted', trashed: [transcript] });
    });

    it('with an engine host too old to know the backstop read, a delete goes ahead as it did before (§8)', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.unknown.add('fs.continuation');
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'deleted', trashed: [transcript] });
    });

    it('a re-point landing during the last check before the Trash stops the delete, and leaves no manifest behind', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      const manifests = (h.service as unknown as { manifests: { put(m: unknown): Promise<void>; get(id: string): Promise<unknown> } }).manifests;
      const put = manifests.put.bind(manifests);
      vi.spyOn(manifests, 'put').mockImplementationOnce(async (m) => {
        await put(m);
        h.index.sessions.continueSession(OLD, NEXT, 'registry'); // the move lands while the manifest is written
      });
      expect(await h.service.remove(record.appId, false)).toMatchObject({ status: 'stop_unconfirmed' });
      expect(h.trashed).toEqual([]);
      expect(existsSync(transcript)).toBe(true);
      expect(await manifests.get(record.appId)).toBeNull();
    });

    it('a transcript naming a successor that nothing holds, or one set apart, is deleted as before', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      h.host.continuations.set(OLD, { successor: NEXT, at: 480 });
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'deleted', trashed: [transcript] });
    });

    // the panel's scalpel-2#4: two records drawn as two (a move made under an older build) are no move of one record
    it('a successor with a record of its own does not hold the old record\'s delete', async () => {
      h.trustDirectory(h.work);
      const transcript = h.writeTranscript(h.work, OLD);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: OLD, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      const next = h.writeTranscript(h.work, NEXT);
      h.index.sessions.upsertFromSummary(summary({ sessionId: NEXT, directory: h.work, transcriptPath: next, slug: '-work' }));
      h.host.continuations.set(OLD, { successor: NEXT, at: 480 });
      h.host.hold(NEXT, { kind: 'background_job', pid: 5151, jobId: NEXT.slice(0, 8) }, h.work);
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'deleted', trashed: [transcript] });
      expect(existsSync(next)).toBe(true);
    });

    it('a delete trashes the current transcript alone: the older one stays on disk under its tombstone', async () => {
      const { record, transcript } = continued();
      const next = h.writeTranscript(h.work, NEXT);
      h.index.sessions.upsertFromSummary(summary({ sessionId: NEXT, directory: h.work, transcriptPath: next, slug: '-work' }));
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'deleted', trashed: [next] });
      expect(existsSync(transcript)).toBe(true);
      expect(h.index.sessions.continuation(OLD, NEXT)).toMatchObject({ state: 'joined', appId: null });
    });

    it('a fork and a side thread made before the successor wrote anything launch from the described transcript', async () => {
      const { record } = continued();
      const fork = await h.service.fork(record.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
      expect(h.host.launches.find((l) => l.appSessionId === fork.appSessionId)).toMatchObject({ resume: { sessionId: OLD, fork: true } });
      const anchor = { kind: 'file-line' as const, locator: `${h.work}/src/x.ts#L1`, label: 'src/x.ts:1', path: `${h.work}/src/x.ts`, line: 1 };
      const thread = await h.service.openSideThread(record.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
      expect(await h.settled(thread.appSessionId)).toMatchObject({ phase: 'ready' });
      expect(h.host.launches.find((l) => l.appSessionId === thread.appSessionId)).toMatchObject({ resume: { sessionId: OLD, fork: true } });
    });
  });

  describe('delete manifest', () => {
    const SID = sessionIdFor(0xde);
    const conversation = () => {
      const transcript = h.writeTranscript(h.work, SID);
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work, transcriptPath: transcript, slug: '-work' })).record;
      const dir = join(transcript, '..');
      mkdirSync(join(dir, SID, 'subagents'), { recursive: true });
      writeFileSync(join(dir, `${SID}.ccr-tip.json`), '{}');
      writeFileSync(join(dir, `${SID}-20260928T120000.cast`), '');
      return { record, dir, transcript };
    };

    it('refuses held and live, and moves nothing when the stop is not confirmed', async () => {
      const { record, transcript } = conversation();
      h.host.hold(SID, { kind: 'background_job', pid: 1, jobId: 'abcd1234' }, h.work);
      expect(await h.service.remove(record.appId, true)).toMatchObject({ status: 'held' });
      h.host.disk.registry.length = 0;
      h.host.reserve(record.appId, { cwd: h.work });
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'live' });
      h.host.stopExits = false;
      expect(await h.service.remove(record.appId, true)).toMatchObject({ status: 'stop_unconfirmed' });
      expect(existsSync(transcript)).toBe(true);
      expect(h.trashed).toEqual([]);
    });

    it('moves recordings, siblings, the sidecar and the transcript last; forgets C3’s files and removes the record', async () => {
      const { record, dir } = conversation();
      h.host.disk.stores.add(record.appId);
      expect(await h.service.remove(record.appId, false)).toEqual({
        status: 'deleted',
        trashed: [join(dir, `${SID}-20260928T120000.cast`), join(dir, `${SID}.ccr-tip.json`), join(dir, SID), join(dir, `${SID}.jsonl`)],
      });
      expect(h.index.sessions.get(record.appId)).toBeNull();
      expect(h.host.disk.stores.has(record.appId)).toBe(false);
      expect(existsSync(join(h.userData, 'sessions', 'deletions', `${record.appId}.json`))).toBe(false);
    });

    it('answers partial naming the failed path with the transcript untouched and the record kept, and completes on retry', async () => {
      const { record, dir, transcript } = conversation();
      h.trashFails = (path) => (path === join(dir, `${SID}.ccr-tip.json`) ? 'EPERM' : null);
      expect(await h.service.remove(record.appId, false)).toEqual({ status: 'partial', trashed: [join(dir, `${SID}-20260928T120000.cast`)], failed: { path: join(dir, `${SID}.ccr-tip.json`), error: 'EPERM' } });
      expect(existsSync(transcript)).toBe(true);
      expect(h.index.sessions.get(record.appId)).not.toBeNull();
      expect(existsSync(join(h.userData, 'sessions', 'deletions', `${record.appId}.json`))).toBe(true);
      h.trashFails = null;
      expect(await h.service.remove(record.appId, false)).toMatchObject({ status: 'deleted', trashed: [join(dir, `${SID}.ccr-tip.json`), join(dir, SID), transcript] });
      expect(h.index.sessions.get(record.appId)).toBeNull();
    });

    it("names the engine's store as the delete sheet says it: the config home the engine reads, `~`-abbreviated under the home directory", () => {
      expect(storeLabel({})).toBe('~/.claude');
      expect(storeLabel({ CLAUDE_CONFIG_DIR: join(homedir(), 'alt-config') })).toBe('~/alt-config');
      expect(storeLabel({ CLAUDE_CONFIG_DIR: `${homedir()}adow/config` })).toBe(`${homedir()}adow/config`);
      expect(storeLabel({ CLAUDE_CONFIG_DIR: '/private/tmp/c10/config' })).toBe('/private/tmp/c10/config');
    });

    it('previews what a delete would move: the transcript, its subagent transcripts and its recordings, moving nothing', async () => {
      const { record, dir, transcript } = conversation();
      writeFileSync(join(dir, SID, 'subagents', 'agent-a1.jsonl'), '');
      writeFileSync(join(dir, SID, 'subagents', 'agent-a2.jsonl'), '');
      writeFileSync(join(dir, SID, 'subagents', 'agent-a2.meta.json'), '{}');
      expect(await h.service.previewDeletion(record.appId)).toEqual({ transcript, subagents: 2, recordings: 1, paths: 4, store: h.trust.configHome }); // the config home the engine reads
      expect(h.trashed).toEqual([]);
      expect(existsSync(join(h.userData, 'sessions', 'deletions', `${record.appId}.json`))).toBe(false);
    });

    it('lists an interrupted deletion for the session tab, and Keep drops its manifest and leaves the conversation', async () => {
      const { record, dir, transcript } = conversation();
      expect(await h.service.listDeletions()).toEqual([]);
      h.trashFails = (path) => (path === join(dir, `${SID}.ccr-tip.json`) ? 'EPERM' : null);
      await h.service.remove(record.appId, false);
      expect(await h.service.listDeletions()).toEqual([
        {
          appSessionId: record.appId,
          engineSessionId: SID,
          paths: [join(dir, `${SID}-20260928T120000.cast`), join(dir, `${SID}.ccr-tip.json`), join(dir, SID), transcript],
          trashed: [join(dir, `${SID}-20260928T120000.cast`)],
          createdAt: expect.any(String),
        },
      ]);
      await h.service.keepDeletion(record.appId);
      expect(await h.service.listDeletions()).toEqual([]);
      expect(existsSync(transcript)).toBe(true);
      expect(h.index.sessions.get(record.appId)).not.toBeNull();
    });

    it('ignores the archive fs.sessionRemoved makes between the transcript move and the removal', async () => {
      const { record, transcript } = conversation();
      h.trashFails = (path) => {
        if (path === transcript) h.host.emitEvent('fs.sessionRemoved', { sessionId: SID, appSessionId: record.appId });
        return null;
      };
      expect(await h.service.remove(record.appId, false)).toMatchObject({ status: 'deleted' });
      expect(h.index.sessions.get(record.appId)).toBeNull();
    });
  });

  describe('rename routing', () => {
    it('renames a ready session through the engine and an exited one through the override', async () => {
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x7e), directory: h.work })).record;
      expect(await h.service.rename(record.appId, '  Named here  ')).toMatchObject({ via: 'override', record: { title: { text: 'Named here', source: 'user' } } });
      h.host.reserve(record.appId, { cwd: h.work, process: 'ready' });
      expect(await h.service.rename(record.appId, 'Live name')).toMatchObject({ via: 'engine' });
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: record.appId, title: 'Live name' }]);
    });
  });

  describe('D-16 reset', () => {
    it('clears every self holder at start, before anything else answers', async () => {
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x16), directory: h.work })).record;
      h.index.sessions.applyEngineStatus(record.appId, { holder: { kind: 'self' } });
      await h.restart();
      expect(h.index.sessions.get(record.appId)!.holder).toEqual({ kind: 'none' });
    });

    it('forgets every bootstrap id a previous run left, in an intent or a resume note, and launches nothing', async () => {
      const id = await create();
      h.host.stopExits = false;
      await h.service.startSession(id, { message: null, options: { trust: 'accepted' } });
      await h.settled(id);
      const bootstrapId = intentFile(h, id)!.progress.bootstrap!.appSessionId;
      mkdirSync(join(h.userData, 'sessions', 'bootstraps'), { recursive: true });
      writeFileSync(join(h.userData, 'sessions', 'bootstraps', '99999999-9999-4999-8999-999999999999.json'), JSON.stringify({ bootstrapId: '99999999-9999-4999-8999-999999999999', appSessionId: id, at: '' }));
      await h.restart();
      expect(h.host.forgotten.sort()).toEqual([bootstrapId, '99999999-9999-4999-8999-999999999999'].sort());
      expect(intentFile(h, id)!.progress.bootstrap).toBeNull();
      expect(readdirSync(join(h.userData, 'sessions', 'bootstraps'))).toEqual([]);
      expect(h.host.launches).toEqual([]);
    });
  });

  describe('trust and reveal', () => {
    it('reads trust with the engine’s environment, and reveals only known places', async () => {
      h.trustDirectory(h.work);
      const link = join(h.root, 'link');
      symlinkSync(h.work, link);
      expect(await h.service.trustCheck(link)).toMatchObject({ trustKey: h.work, trusted: true, configPath: join(h.trust.configHome, '.claude.json') });
      h.index.projects.add(h.work);
      await expect(h.service.revealPath(h.work, null)).resolves.toBeUndefined();
      await expect(h.service.revealPath(h.root, null)).rejects.toThrow('not a project');
    });
  });
});

// C12 start: the launch gate (C12 execution document, Interfaces "Engine custody", the launch gate; Acceptance item 7):
// main refuses a launch itself when the engine host does not hold the configured binary (W13: custody is retired; the
// gate is the configure push's), when a setup or a resume begins and before anything it would have to undo: no
// worktree, no record, no unfollow, no trust bootstrap, nothing spawned.
describe('the launch gate', () => {
  const REFUSAL = { status: 'refused' as const, reason: 'host_unavailable' as const, message: 'The engine host is crashed and holds no engine configuration. Restart MAWS.' };
  const SID = sessionIdFor(0xc12);
  let h: SessionHarness;
  let repo: ScratchRepo;
  let verdict: () => Promise<{ reason: string; message: string } | null>;
  beforeEach(async () => {
    verdict = async () => REFUSAL;
    h = await new SessionHarness({ launchGate: () => verdict() }).start();
    repo = await ScratchRepo.create({ sentinels: false });
    h.trustDirectory(repo.root, h.work);
  });
  afterEach(() => {
    repo.dispose();
    h.dispose();
  });

  it('fails a setup before its worktree step and its record, with the refusal a launch answers', async () => {
    const location = { kind: 'newWorktree' as const, repoRoot: repo.root, name: 'gated', branch: { kind: 'new' as const, name: 'worktree-gated', base: 'HEAD' } };
    const { appSessionId: id } = await h.service.create({ projectId: null, location });
    expect(await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } })).toEqual({ status: 'starting', appSessionId: id });
    expect(await h.settled(id)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: `host_unavailable: ${REFUSAL.message}`, resources: { worktree: null, record: 'none', transcript: 'none' } } });
    expect(h.setupEvents(id).map((e) => e.phase)).toEqual(['failed']); // not even `worktree`
    expect(h.host.launches).toEqual([]); // no bootstrap, no launch
    expect(h.index.sessions.get(id)).toBeNull();
    expect(existsSync(join(repo.root, '.claude', 'worktrees', 'gated'))).toBe(false);
    expect(intentFile(h, id)).toMatchObject({ progress: { worktree: null, lastFailure: { phase: 'launching' } } });
  });

  it('fails a resume before the trust bootstrap and fs.unfollow; the record stays', async () => {
    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work })).record;
    await h.service.startSession(record.appId, { message: OK_MESSAGE, options: { trust: 'accepted' } });
    expect(await h.settled(record.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: `host_unavailable: ${REFUSAL.message}`, resources: { record: 'kept' } } });
    expect(h.host.launches).toEqual([]);
    expect(h.host.calledWith('fs.unfollow')).toEqual([]);
    expect(h.index.sessions.get(record.appId)).toMatchObject({ engineSessionId: SID });
  });

  it('a gate that ran out of time fails the setup with the host’s state named, launching nothing', async () => {
    const message = 'The engine host is starting and did not take the engine configuration within 30 s. Try again once it is ready, or restart MAWS.';
    verdict = async () => ({ reason: 'host_unavailable', message });
    const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } });
    await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: `host_unavailable: ${message}`, resources: { record: 'none' } } });
    expect(h.host.launches).toEqual([]);
  });

  it('holds a setup until the gate answers, and a passing gate lets the launch go', async () => {
    let pass!: () => void;
    verdict = () => new Promise((resolve) => (pass = () => resolve(null)));
    const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } });
    await h.service.startSession(id, { message: OK_MESSAGE, options: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.host.launches).toEqual([]);
    pass();
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches).toHaveLength(1);
  });
});
// C12 end

describe('E13: the session\'s cua socket in its launch (the in-app browser spec of 2026-10-08)', () => {
  let h: SessionHarness;
  const asked: string[] = [];
  beforeEach(async () => {
    asked.length = 0;
    h = await new SessionHarness({ browserBackend: (appSessionId) => (asked.push(appSessionId), `/u/browser/cua/${appSessionId}.sock`) }).start();
  });
  afterEach(() => h.dispose());

  it('an intent\'s launch and a record\'s resume carry CUA_BROWSER_BACKENDS for their own session; the trust bootstrap does not', async () => {
    const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } });
    await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    const [bootstrap, launch] = h.host.launches;
    expect(bootstrap!.appSessionId).not.toBe(id);
    expect(bootstrap!.extraSettings).toBeNull();
    expect(launch).toMatchObject({ appSessionId: id, extraSettings: { env: { CUA_BROWSER_BACKENDS: `/u/browser/cua/${id}.sock` } } });
    expect(asked).toEqual([id]);

    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xe13), directory: h.work })).record;
    await h.service.startSession(record.appId, { message: null, options: { trust: 'declined' } });
    await h.settled(record.appId);
    expect(h.host.launches.at(-1)).toMatchObject({ appSessionId: record.appId, extraSettings: { env: { CUA_BROWSER_BACKENDS: `/u/browser/cua/${record.appId}.sock` } } });
  });
});

// P2-C start (2026-10-09): the owner channel's decision on the session service's launches (the P2-C document, Design §2,
// §3, §9; acceptance G1 for MAWS's side): every MAWS-owned launch but the trust bootstrap is decided and recorded, and a
// fork takes its parent's override with its record
describe('P2-C: the to-human lane on the session service’s launches', () => {
  let h: SessionHarness;
  let appEnabled: boolean;
  beforeEach(async () => {
    appEnabled = true;
    h = await new SessionHarness({
      ownerChannel: (index) => new OwnerChannelLaunches({ store: index.ownerChannel, appEnabled: () => appEnabled, systemRoot: join(homedir(), 'no-such-system-root'), log: () => {} }),
    }).start();
  });
  afterEach(() => h.dispose());
  // a session recorded under MAWS's last full contract (P4-R7z: renders anew at its next launch)
  const contractTranscript = (cwd: string, sessionId: SessionId) =>
    h.writeTranscript(cwd, sessionId, `${JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['You are an agent.', LEGACY_CONTRACT_7.text] } })}\n`);
  // P4-R7z: the to-human plugin's style (it declares 6, its message tool) selected in the engine's settings, the plugin on
  const pluginStyle = () => installToHumanPlugin(h.trust.configHome);

  it('a new session’s launch under the plugin’s style carries the supplement and the advertisement and is recorded; the trust bootstrap carries neither', async () => {
    pluginStyle();
    const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } });
    await h.service.startSession(id, { message: OK_MESSAGE, options: { trust: 'accepted' } });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    const [bootstrap, launch] = h.host.launches;
    expect(bootstrap!.appSessionId).not.toBe(id);
    expect(bootstrap).not.toHaveProperty('appendSystemPrompt');
    expect(bootstrap!.extraSettings).toBeNull();
    // C7: a new session is served the engine's question tool, a sheet launch on this host, so its supplement is 5
    expect(launch).toMatchObject({ appSessionId: id, appendSystemPrompt: TO_HUMAN_SUPPLEMENT_SHEET, extraSettings: { env: { [NATIVE_TO_HUMAN_ENV]: String(TO_HUMAN_MIRROR_VERSION) } } }); // P4-R7z: 8, MAWS offering no message tool; U2b: MAWS draws the view
    expect(launch).not.toHaveProperty('systemPromptSnapshot');
    const row = h.index.ownerChannel.session(id);
    expect(row).toMatchObject({ desired: 'external-style-plus-supplement', recorded: 'unrecorded', appended: true, snapshotOff: false, applied: 'external-style-plus-supplement' });
    expect(row?.launchId).toEqual(expect.any(String)); // the host's answer to this launch
    // U2b: the advertisement was reserved before the send and bound to the host's answer
    expect(row?.advertised).toMatchObject({ launchId: row?.launchId, number: TO_HUMAN_MIRROR_VERSION, plugin: true });
    expect(row?.enabledAt).not.toBeNull();
  });

  it('a resume with the session’s override off passes "off" over a recorded contract, with no append and no variable', async () => {
    const SID = sessionIdFor(0xc2);
    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work })).record;
    contractTranscript(h.work, SID);
    h.index.ownerChannel.setOverride(record.appId, 'off');
    await h.service.startSession(record.appId, { message: null, options: { trust: 'declined' } });
    expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready' });
    const launch = h.host.launches.at(-1)!;
    expect(launch).toMatchObject({ appSessionId: record.appId, systemPromptSnapshot: 'off', extraSettings: null });
    expect(launch).not.toHaveProperty('appendSystemPrompt');
    expect(h.index.ownerChannel.session(record.appId)).toMatchObject({ override: 'off', desired: 'off', recorded: 'contract:7', snapshotOff: true, applied: 'off', enabledAt: null });
  });

  it('a fork takes its parent’s override with its record and reads the parent’s transcript', async () => {
    const SID = sessionIdFor(0xc3);
    h.trustDirectory(h.work);
    const src = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work })).record;
    contractTranscript(h.work, SID);
    h.index.ownerChannel.setOverride(src.appId, 'off');
    const outcome = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(outcome.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(h.index.ownerChannel.override(outcome.appSessionId)).toBe('off');
    expect(h.host.launches.at(-1)).toMatchObject({ appSessionId: outcome.appSessionId, resume: { sessionId: SID, fork: true }, systemPromptSnapshot: 'off' });
    expect(h.index.ownerChannel.session(outcome.appSessionId)).toMatchObject({ recorded: 'contract:7', applied: 'off' });
  });

  // Board ticket 421 (Interfaces §F, D8, D12): the supplement is chosen from the set the attempt serves. The question sheet's
  // C5 (F6): on a host that lists engine.questionSheet the engine's question tool is a sheet launch's, supplement 5
  it('board ticket 421: a new session asking with the engine’s question tool appends supplement 5 on this host, 4 on one without engine.questionSheet; on an older host it is served the full set, with supplement 3', async () => {
    pluginStyle();
    h.trustDirectory(h.work);
    const engineSet: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };
    const started = async () => {
      const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } });
      await h.service.patch(id, { mawsTools: engineSet });
      await h.service.startSession(id, { message: null, options: {} });
      expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
      return h.host.launches.find((l) => l.appSessionId === id)!;
    };
    expect(await started()).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT_SHEET, mawsTools: engineSet });
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY);
    expect(await started()).toMatchObject({ appendSystemPrompt: TO_HUMAN_SUPPLEMENT_ENGINE, mawsTools: engineSet });
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_MAWS_TOOLS_CAPABILITY && c !== ENGINE_QUESTION_SHEET_CAPABILITY);
    const older = await started();
    expect(older.appendSystemPrompt).toBe(TO_HUMAN_SUPPLEMENT);
    expect(older).not.toHaveProperty('mawsTools');
    expect(h.index.sessions.get(older.appSessionId)).not.toHaveProperty('mawsTools');
  });
});
// P2-C end

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E, D1, D3, D5, D8): a set travels from
// a create intent, seeded from the machine's default, to its record and its launch; a resume keeps the record's and a fork
// its source's; the set an attempt serves is answered once, and a session never runs under another list than its own.
// The question sheet's C7: under the e2e seam that serves a new session a `maws` as before the flip, which these cases
// keep testing; the flip's own cases are below.
describe('board ticket 421: the set of MAWS’s tools kept with the session', () => {
  const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' };
  const DOCS_OFF: MawsToolSet = { ...FULL_MAWS_TOOL_SET, documents: false };
  let h: SessionHarness;
  let settings: C10Settings;
  beforeEach(async () => {
    settings = C10_SETTING_DEFAULTS;
    h = await new SessionHarness({ settings: () => settings, env: SERVE_ASK }).start();
    h.trustDirectory(h.work);
  });
  afterEach(() => h.dispose());

  const olderHost = () => void (h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_MAWS_TOOLS_CAPABILITY));
  const launchesOf = (id: string) => h.host.launches.filter((l) => l.appSessionId === id);
  const create = async () => (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
  // a session MAWS launched before, under `set` (none: the full set), its transcript on disk
  const launchedRecord = (set: MawsToolSet | null, n: number): SessionRecord => {
    const appSessionId = randomUUID() as AppSessionId;
    const sessionId = sessionIdFor(0x4210 + n);
    h.index.sessions.createForLaunch({
      appSessionId, directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null,
      permissionMode: { requested: 'default', effective: 'default', refusal: null }, ...(set !== null && { mawsTools: set }),
    });
    h.index.sessions.setRoute(appSessionId, C10_SETTING_DEFAULTS.gateway.defaultRoute); // as its launch recorded it
    h.index.sessions.bindEngineId(appSessionId, sessionId);
    h.writeTranscript(h.work, sessionId);
    return h.index.sessions.get(appSessionId)!;
  };
  const start = async (id: AppSessionId, nth = 1) => {
    await h.service.startSession(id, { message: null, options: {} });
    return h.settled(id, nth);
  };

  it('create seeds a new intent’s set from the machine’s default, and writes none at the full set', async () => {
    settings = { ...C10_SETTING_DEFAULTS, mawsTools: PARTIAL };
    const seeded = await h.service.create({ projectId: null, location: null });
    expect(seeded.intent.mawsTools).toEqual(PARTIAL);
    expect(intentFile(h, seeded.appSessionId)!.mawsTools).toEqual(PARTIAL);
    settings = C10_SETTING_DEFAULTS;
    const full = await h.service.create({ projectId: null, location: null });
    expect(full.intent).not.toHaveProperty('mawsTools');
    expect(intentFile(h, full.appSessionId)).not.toHaveProperty('mawsTools');
  });

  it('a patch keeps a set that is not full and removes the key at the full set; on a fork’s intent it is refused and nothing changes', async () => {
    const id = await create();
    expect((await h.service.patch(id, { mawsTools: DOCS_OFF })).mawsTools).toEqual(DOCS_OFF);
    expect(intentFile(h, id)!.mawsTools).toEqual(DOCS_OFF);
    expect(await h.service.patch(id, { mawsTools: FULL_MAWS_TOOL_SET })).not.toHaveProperty('mawsTools');
    expect(intentFile(h, id)).not.toHaveProperty('mawsTools');
    // a fork's intent, kept by a failed start
    const src = launchedRecord(null, 1);
    h.host.script = () => ({ answer: { refused: 'binary_missing', message: 'no engine binary' } });
    const fork = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'failed' });
    const before = intentFile(h, fork.appSessionId)!;
    await expect(h.service.patch(fork.appSessionId, { mawsTools: PARTIAL })).rejects.toMatchObject({ reason: 'invalid', field: 'mawsTools' });
    expect(intentFile(h, fork.appSessionId)).toEqual(before);
  });

  it('a new session launches and records its intent’s set on a host that lists engine.mawsTools; at the full set neither carries one', async () => {
    const id = await create();
    await h.service.patch(id, { mawsTools: PARTIAL });
    expect(await start(id)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(id)).toHaveLength(1);
    expect(launchesOf(id)[0]!.mawsTools).toEqual(PARTIAL);
    expect(h.index.sessions.get(id)!.mawsTools).toEqual(PARTIAL);
    const plain = await create();
    expect(await start(plain)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(plain)[0]).not.toHaveProperty('mawsTools');
    expect(h.index.sessions.get(plain)).not.toHaveProperty('mawsTools');
  });

  it('a new session on an older host is served the full set: no set on its spec or its record', async () => {
    olderHost();
    const id = await create();
    await h.service.patch(id, { mawsTools: PARTIAL });
    expect(await start(id)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(id)[0]).not.toHaveProperty('mawsTools');
    expect(h.index.sessions.get(id)).not.toHaveProperty('mawsTools');
  });

  it('a resume keeps its record’s set, whatever the default is now, and its retry sends the same spec; a record with none resumes at the full set', async () => {
    settings = { ...C10_SETTING_DEFAULTS, mawsTools: DOCS_OFF };
    const kept = launchedRecord(PARTIAL, 2);
    let n = 0;
    h.host.script = () => (++n === 1 ? { exit: { error: NO_OUTPUT_TEXT, code: 'no_output' } } : {});
    expect(await start(kept.appId)).toMatchObject({ phase: 'ready' });
    const [first, retry] = launchesOf(kept.appId);
    expect(first!.mawsTools).toEqual(PARTIAL);
    expect(retry).toMatchObject({ ...first, retry: { attempt: 2 } });
    h.host.script = () => ({});
    const none = launchedRecord(null, 3);
    expect(await start(none.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(none.appId)[0]).not.toHaveProperty('mawsTools');
  });

  it('on an older host a resume of a session whose set is not full is refused with the sentence and nothing launched; at the full set it goes', async () => {
    olderHost();
    const kept = launchedRecord(PARTIAL, 4);
    expect(await start(kept.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: MAWS_TOOLS_UNSUPPORTED } });
    expect(launchesOf(kept.appId)).toEqual([]);
    expect(h.host.calledWith('fs.unfollow')).toEqual([]); // refused before the handover
    expect(h.index.sessions.get(kept.appId)!.mawsTools).toEqual(PARTIAL);
    const none = launchedRecord(null, 5);
    expect(await start(none.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(none.appId)[0]).not.toHaveProperty('mawsTools');
  });

  it('a fork takes its source’s set, and the full set from a source with none; on an older host a fork of a set not full is refused', async () => {
    settings = { ...C10_SETTING_DEFAULTS, mawsTools: DOCS_OFF }; // a fork never reads the default
    const src = launchedRecord(PARTIAL, 6);
    const fork = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(fork.appSessionId)[0]!.mawsTools).toEqual(PARTIAL);
    expect(h.index.sessions.get(fork.appSessionId)!.mawsTools).toEqual(PARTIAL);
    const plain = launchedRecord(null, 7);
    const plainFork = await h.service.fork(plain.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(plainFork.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(plainFork.appSessionId)[0]).not.toHaveProperty('mawsTools');
    expect(h.index.sessions.get(plainFork.appSessionId)).not.toHaveProperty('mawsTools');

    olderHost();
    const refused = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(refused.appSessionId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: MAWS_TOOLS_UNSUPPORTED, resources: { record: 'none' } } });
    expect(launchesOf(refused.appSessionId)).toEqual([]);
    expect(h.index.sessions.get(refused.appSessionId)).toBeNull();
    const plainAgain = await h.service.fork(plain.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(plainAgain.appSessionId)).toMatchObject({ phase: 'ready' });
  });
});

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, F5, §R; A.h's launch): a
// session whose record holds a sheet is resumed as a sheet launch, whatever its stored question tool, and its record keeps
// its set; a session with no sheet, a fork of one that has a sheet, and a host without engine.questionSheet launch as
// before. A launch of the engine's question tool names the sheet's home in its settings, the same at every start. C7:
// under the e2e seam that serves a new session's `maws` as before the flip.
describe('the question sheet’s C5: a launch with the sheet', () => {
  const SHEET_HOME = '/tmp/maws-c5-sheet-home';
  const holding = new Set<string>();
  const asked: string[] = [];
  let h: SessionHarness;
  beforeEach(async () => {
    holding.clear();
    asked.length = 0;
    // a record that holds a sheet: one pending answer; any other, none
    const pending = (session: string) => ({ v: 1, session, seq: 2, open: [], hidden: [], sent: [], pending: [{ id: 'q1', key: 'k-answer-1' }], closed: {} }) as unknown as SheetModel;
    const read = async (id: string) => (asked.push(id), holding.has(id) ? { status: 'ok' as const, model: pending(id) } : { status: 'none' as const });
    h = await new SessionHarness({ sheet: { home: async () => SHEET_HOME, read }, env: SERVE_ASK }).start();
    h.trustDirectory(h.work);
  });
  afterEach(() => h.dispose());

  const launchesOf = (id: string) => h.host.launches.filter((l) => l.appSessionId === id);
  const launchedRecord = (set: MawsToolSet | null, n: number): SessionRecord => {
    const appSessionId = randomUUID() as AppSessionId;
    const sessionId = sessionIdFor(0xc500 + n);
    h.index.sessions.createForLaunch({
      appSessionId, directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null,
      permissionMode: { requested: 'default', effective: 'default', refusal: null }, ...(set !== null && { mawsTools: set }),
    });
    h.index.sessions.setRoute(appSessionId, C10_SETTING_DEFAULTS.gateway.defaultRoute); // as its launch recorded it
    h.index.sessions.bindEngineId(appSessionId, sessionId);
    h.writeTranscript(h.work, sessionId);
    return h.index.sessions.get(appSessionId)!;
  };
  const start = async (id: AppSessionId, nth = 1) => {
    await h.service.startSession(id, { message: null, options: {} });
    return h.settled(id, nth);
  };
  const homeOf = (spec: { extraSettings: Record<string, unknown> | null }) => (spec.extraSettings?.env as Record<string, unknown> | undefined)?.SMINOS_HOME;

  it('a resume of a session set to MAWS whose record holds a sheet: the engine’s question tool and the home for that launch, its record’s set unchanged', async () => {
    const kept = launchedRecord(null, 1); // at the full set: its question tool `maws`
    holding.add(kept.engineSessionId!);
    expect(await start(kept.appId)).toMatchObject({ phase: 'ready' });
    const [launch] = launchesOf(kept.appId);
    expect(launch!.mawsTools).toEqual({ ...FULL_MAWS_TOOL_SET, question: 'engine' });
    expect(homeOf(launch!)).toBe(SHEET_HOME);
    expect(asked).toEqual([kept.engineSessionId]); // read once for the attempt
    expect(h.index.sessions.get(kept.appId)).not.toHaveProperty('mawsTools'); // nothing written back
    // a set of its own keeps every group but the question tool
    const partial: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' };
    const own = launchedRecord(partial, 2);
    holding.add(own.engineSessionId!);
    expect(await start(own.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(own.appId)[0]!.mawsTools).toEqual({ ...partial, question: 'engine' });
    expect(h.index.sessions.get(own.appId)!.mawsTools).toEqual(partial);
  });

  it('a resume whose record holds nothing, or on a host without engine.questionSheet, launches with its stored tool and no home', async () => {
    const plain = launchedRecord(null, 3);
    expect(await start(plain.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(plain.appId)[0]).not.toHaveProperty('mawsTools');
    expect(homeOf(launchesOf(plain.appId)[0]!)).toBeUndefined();
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY);
    const held = launchedRecord(null, 4);
    holding.add(held.engineSessionId!);
    expect(await start(held.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(held.appId)[0]).not.toHaveProperty('mawsTools');
  });

  it('a fork of a session whose record holds a sheet keeps its source’s tool: its new conversation has no sheet', async () => {
    const src = launchedRecord(null, 5);
    holding.add(src.engineSessionId!);
    const fork = await h.service.fork(src.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(fork.appSessionId)[0]).not.toHaveProperty('mawsTools');
    expect(asked).toEqual([]);
  });

  it('a new session whose question tool is Default names the home; one set to MAWS names none', async () => {
    const create = async () => (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
    const engine = await create();
    await h.service.patch(engine, { mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } });
    expect(await start(engine)).toMatchObject({ phase: 'ready' });
    expect(homeOf(launchesOf(engine)[0]!)).toBe(SHEET_HOME);
    const maws = await create();
    expect(await start(maws)).toMatchObject({ phase: 'ready' });
    expect(homeOf(launchesOf(maws)[0]!)).toBeUndefined();
  });

  it('a new Default session on a host without engine.questionSheet names no home: it launches as today (F3, F40)', async () => {
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY);
    const engine = (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
    await h.service.patch(engine, { mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } });
    expect(await start(engine)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(engine)[0]!.mawsTools).toEqual({ ...FULL_MAWS_TOOL_SET, question: 'engine' });
    expect(homeOf(launchesOf(engine)[0]!)).toBeUndefined();
  });
});

// The question sheet's C7, the flip (docs/doperpowers/specs/2026-11-23-question-sheet-design.md, C7 and §9; the owner's
// word of 2026-12-24): a new conversation is served the engine's question tool, a sheet launch on a host that lists
// engine.questionSheet; one MAWS launched before keeps its own in a resume, a fork and after a `/clear`, so its prompt cache
// is read; a session found on disk is new at the first launch MAWS makes of it, and keeps what that launch was served.
describe('the question sheet’s C7: a new conversation is served no ask, one that had it keeps it', () => {
  const SHEET_HOME = '/tmp/maws-c7-sheet-home';
  const ENGINE: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };
  const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' };
  let h: SessionHarness;
  beforeEach(async () => {
    h = await new SessionHarness({ sheet: { home: async () => SHEET_HOME, read: async () => ({ status: 'none' as const }) } }).start();
    h.trustDirectory(h.work);
  });
  afterEach(() => h.dispose());

  const launchesOf = (id: string) => h.host.launches.filter((l) => l.appSessionId === id);
  const homeOf = (spec: { extraSettings: Record<string, unknown> | null }) => (spec.extraSettings?.env as Record<string, unknown> | undefined)?.SMINOS_HOME;
  const create = async () => (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
  const launchedRecord = (set: MawsToolSet | null, n: number): SessionRecord => {
    const appSessionId = randomUUID() as AppSessionId;
    const sessionId = sessionIdFor(0xc700 + n);
    h.index.sessions.createForLaunch({
      appSessionId, directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null,
      permissionMode: { requested: 'default', effective: 'default', refusal: null }, ...(set !== null && { mawsTools: set }),
    });
    h.index.sessions.setRoute(appSessionId, C10_SETTING_DEFAULTS.gateway.defaultRoute); // as its launch recorded it
    h.index.sessions.bindEngineId(appSessionId, sessionId);
    h.writeTranscript(h.work, sessionId);
    return h.index.sessions.get(appSessionId)!;
  };
  const start = async (id: AppSessionId) => {
    await h.service.startSession(id, { message: null, options: {} });
    return h.settled(id);
  };

  it('a new session at the factory default, or set to MAWS, is a sheet launch with the engine’s question tool, and its record holds what it was served', async () => {
    const plain = await create();
    const own = await create();
    await h.service.patch(own, { mawsTools: PARTIAL });
    for (const [id, served] of [[plain, ENGINE], [own, { ...PARTIAL, question: 'engine' }]] as const) {
      expect(await start(id)).toMatchObject({ phase: 'ready' });
      expect(launchesOf(id)[0]!.mawsTools).toEqual(served);
      expect(homeOf(launchesOf(id)[0]!)).toBe(SHEET_HOME);
      expect(h.index.sessions.get(id)!.mawsTools).toEqual(served);
    }
  });

  it('a session served ask before the flip keeps it, its record as it was: in a resume, and in a fork', async () => {
    for (const [stored, n] of [[null, 1], [PARTIAL, 2]] as const) {
      const kept = launchedRecord(stored, n);
      const servedAsBefore = (id: string) => {
        const [launch] = launchesOf(id);
        if (stored === null) expect(launch).not.toHaveProperty('mawsTools');
        else expect(launch!.mawsTools).toEqual(stored);
        expect(homeOf(launch!)).toBeUndefined();
        expect(h.index.sessions.get(id as AppSessionId)!.mawsTools).toEqual(stored ?? undefined);
      };
      expect(await start(kept.appId)).toMatchObject({ phase: 'ready' });
      servedAsBefore(kept.appId);
      const fork = await h.service.fork(kept.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
      servedAsBefore(fork.appSessionId);
    }
  });

  it('a session found on disk is served the engine’s at its first launch by MAWS, which its record then holds, so the next launch is served the same; a fork of one too', async () => {
    const discovered = (n: number) => {
      const sessionId = sessionIdFor(0xc710 + n);
      h.writeTranscript(h.work, sessionId);
      const appSessionId = randomUUID() as AppSessionId;
      h.index.sessions.createForLaunch({
        appSessionId, directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null,
        permissionMode: { requested: 'default', effective: 'default', refusal: null },
      });
      h.index.sessions.bindEngineId(appSessionId, sessionId); // with no route: no launch of MAWS's
      return appSessionId;
    };
    const id = discovered(1);
    expect(await start(id)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(id)[0]!.mawsTools).toEqual(ENGINE);
    expect(homeOf(launchesOf(id)[0]!)).toBe(SHEET_HOME);
    expect(h.index.sessions.get(id)!.mawsTools).toEqual(ENGINE);
    const source = discovered(2);
    const fork = await h.service.fork(source, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(fork.appSessionId)[0]!.mawsTools).toEqual(ENGINE);
    expect(h.index.sessions.get(source)).not.toHaveProperty('mawsTools');
  });

  it('on a host without engine.mawsTools: a new session and a resume at the full set as before; a resume of a set not full refused before any launch', async () => {
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_MAWS_TOOLS_CAPABILITY && c !== ENGINE_QUESTION_SHEET_CAPABILITY);
    const fresh = await create();
    expect(await start(fresh)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(fresh)[0]).not.toHaveProperty('mawsTools');
    const old = launchedRecord(null, 3);
    expect(await start(old.appId)).toMatchObject({ phase: 'ready' });
    expect(launchesOf(old.appId)[0]).not.toHaveProperty('mawsTools');
    const partial = launchedRecord(PARTIAL, 4);
    expect(await start(partial.appId)).toMatchObject({ phase: 'failed', outcome: { kind: 'error', message: MAWS_TOOLS_UNSUPPORTED } });
    expect(launchesOf(partial.appId)).toEqual([]);
  });
});

// P3-H (P3 Decision Log 88): `requireEmptyMessage` marks a start that must run no model turn (a connector's owner Start).
// Main refuses it while a first message is in the request or retained for the session (an intent's, or a resume's
// behind a card), changing nothing: the message stays where it was, for the owner to send or discard. Without the
// option, every start keeps today's semantics (covered above).
describe('a start that requires no message (P3-H, Decision Log 88)', () => {
  let h: SessionHarness;
  beforeEach(async () => {
    h = await new SessionHarness().start();
  });
  afterEach(() => h.dispose());

  const EMPTY = { requireEmptyMessage: true } as const;
  const create = async () => (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
  const recordAt = () => h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xd88), directory: h.work })).record;

  it('refuses an intent holding a first message a card kept, and keeps the message; the plain start still sends it', async () => {
    const id = await create();
    expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(intentFile(h, id)).toMatchObject({ message: OK_MESSAGE });
    expect(await h.service.startSession(id, { message: null, options: { ...EMPTY, trust: 'accepted' } })).toMatchObject({ status: 'refused', appSessionId: id });
    expect(intentFile(h, id)).toMatchObject({ message: OK_MESSAGE, trust: 'unanswered' });
    expect(h.host.launches).toEqual([]);
    await h.service.startSession(id, { message: null, options: { trust: 'accepted' } });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(h.host.calledWith('session.send')).toHaveLength(1);
  });

  it('refuses one carrying a message itself, persisting nothing of it', async () => {
    const id = await create();
    expect(await h.service.startSession(id, { message: OK_MESSAGE, options: EMPTY })).toMatchObject({ status: 'refused' });
    expect(intentFile(h, id)).toMatchObject({ message: null });
    expect(h.host.launches).toEqual([]);
  });

  it('starts an intent with no message, and runs no turn', async () => {
    const id = await create();
    expect(await h.service.startSession(id, { message: null, options: { ...EMPTY, trust: 'accepted' } })).toMatchObject({ status: 'starting' });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(h.host.calledWith('session.send')).toEqual([]);
  });

  it('refuses a record’s resume while a resume’s message is retained behind a card, and the message stays retained', async () => {
    const record = recordAt();
    expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(await h.service.startSession(record.appId, { message: null, options: { ...EMPTY, trust: 'accepted' } })).toMatchObject({ status: 'refused' });
    expect(h.host.launches).toEqual([]);
    await h.service.startSession(record.appId, { message: null, options: { trust: 'accepted' } });
    expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready' });
    expect(h.host.calledWith('session.send')).toHaveLength(1); // the retained message, sent by the owner's own start
  });

  it('refuses an acquisition for a read while a resume’s message is retained, and resumes once none is', async () => {
    const record = recordAt();
    expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(await h.service.acquire(record.appId, 'read', { ...EMPTY, trust: 'accepted' })).toMatchObject({ status: 'refused', appSessionId: record.appId });
    expect(h.host.launches).toEqual([]);
    expect(await h.service.release(record.appId)).toBeNull();
    expect(await h.service.acquire(record.appId, 'read', { ...EMPTY, trust: 'accepted' })).toMatchObject({ status: 'ready', launched: true });
    expect(h.host.calledWith('session.send')).toEqual([]);
  });

  // The question sheet's C5 (the branch review, finding 5): the sheet's teller, refused while a message was retained, is
  // told when it is let go with no change to the session's record, and starts the session for an answer owed then
  it('tells its listeners when a retained message is let go: by release, by a discard, by a guard that hands it back', async () => {
    const cleared: AppSessionId[] = [];
    const off = h.service.onMessageCleared((id) => cleared.push(id));
    const record = recordAt();
    expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(cleared).toEqual([]);
    expect(await h.service.release(record.appId)).toBeNull(); // Back to editing
    expect(cleared).toEqual([record.appId]);
    expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    h.host.registryError = 'holder registry unreadable: EACCES';
    await expect(h.service.startSession(record.appId, { message: null, options: { trust: 'accepted' } })).rejects.toThrow('EACCES'); // the guard hands it back
    h.host.registryError = null;
    expect(cleared).toEqual([record.appId, record.appId]);
    const id = await create();
    expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(await h.service.discard(id)).toEqual({ leftover: null });
    expect(cleared).toEqual([record.appId, record.appId, id]);
    off();
    expect(await h.service.release(record.appId)).toBeNull();
    expect(cleared).toHaveLength(3);
  });

  // Send to's acquisition for its own send (the human prompt path's fallback when the session went cold): the retained
  // message neither goes nor is dropped; the owner's own start sends it later
  it('refuses an acquisition for a send while a resume’s message is retained, keeping the message for the owner', async () => {
    const record = recordAt();
    expect(await h.service.startSession(record.appId, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust' });
    expect(await h.service.acquire(record.appId, 'send', { ...EMPTY, trust: 'accepted' })).toMatchObject({ status: 'refused', appSessionId: record.appId });
    expect(h.host.launches).toEqual([]);
    expect(h.host.calledWith('session.send')).toEqual([]);
    await h.service.startSession(record.appId, { message: null, options: { trust: 'accepted' } });
    expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready' });
    expect(h.host.calledWith('session.send')).toHaveLength(1); // the retained message, still there for the owner's start
  });
});

// P5 O12 M11 (docs/doperpowers/plans/2026-10-27-p5-o12-sminos-owners.md, Interfaces §H): every launch of a record a remote
// member spawned names its spawner with its proof in place, an acquisition's and a no-output retry's included, the proof
// written again before each launch (here, after the first attempt lost it)
describe('P5 O12 M11: the spawner named at every launch of a spawned record', () => {
  let h: SessionHarness;
  beforeEach(async () => {
    h = await new SessionHarness().start();
  });
  afterEach(() => h.dispose());

  it('an acquisition’s resume and its no-output retry each find the proof before their launch', async () => {
    h.trustDirectory(h.work);
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: 'op-0123456789abcdef', action: { action: 'session.spawn', device: 'dev-1', opId: 'op-0123456789abcdef' } };
    const permissionMode = { requested: 'default' as const, effective: 'default' as const, refusal: null };
    const record = h.index.sessions.createForLaunch({ directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode, launchedBy }).record;
    h.index.sessions.bindEngineId(record.appId, sessionIdFor(0xa11));
    const proofFile = join(h.userData, 'sessions', 'launched-by', `${record.appId}.json`);
    const found: boolean[] = [];
    let n = 0;
    h.host.script = (spec) => {
      found.push(spec.launchedBy !== undefined && existsSync(spec.launchedBy.proofFile));
      n += 1;
      if (n > 1) return {};
      rmSync(proofFile); // lost after the first launch: the retry writes it again
      return { exit: { error: NO_OUTPUT_TEXT, code: 'no_output' } };
    };
    expect(await h.service.acquire(record.appId, 'send', {})).toMatchObject({ status: 'ready', launched: true });
    const named = { appSessionId: record.appId, member: 'mem-a', device: 'dev-1', opId: 'op-0123456789abcdef', proofFile };
    expect(h.host.launches.map((spec) => [spec.launchedBy, spec.retry])).toEqual([[named, undefined], [named, { attempt: 2, maxAttempts: 2, reason: RETRY_REASON }]]);
    expect(found).toEqual([true, true]);
    expect(JSON.parse(readFileSync(proofFile, 'utf8'))).toEqual(launchedBy);
  });
});

// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The route" and "The relay check and the
// features"): the machine route through the service, on the machine's resolved base URL (the user settings under the
// harness's config home, the project's own; managed settings beneath the harness's scratch system root, never the
// machine's); `machine` goes only to a host that lists engine.route-machine, an older one gets the legacy route where it
// reaches the same inference, and nothing else
describe('the machine route (P5 O7 M9)', () => {
  const RELAY = 'http://127.0.0.1:8641';
  const OTHER = 'https://inference.example.invalid';
  const MACHINE: C10Settings = { gateway: { defaultRoute: 'gateway', relayUnreachable: 'ask', route: 'machine' }, engine: { subagentModel: null, mcpServers: [], launchProfile: userScopeProfile() }, permissions: { autoFallback: 'acceptEdits' }, mawsTools: FULL_MAWS_TOOL_SET };
  let h: SessionHarness;
  beforeEach(async () => {
    h = await new SessionHarness({ settings: () => MACHINE }).start();
    h.trustDirectory(h.work);
  });
  afterEach(() => h.dispose());

  const userBaseUrl = (value: string) => writeFileSync(join(h.trust.configHome, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: value } }));
  const projectSettings = (text: string) => {
    mkdirSync(join(h.work, '.claude'), { recursive: true });
    writeFileSync(join(h.work, '.claude', 'settings.json'), text);
  };
  const create = async () => (await h.service.create({ projectId: null, location: { kind: 'directory', path: h.work } })).appSessionId;
  const started = async (id: AppSessionId, options: StartOptions = {}) => {
    expect(await h.service.startSession(id, { message: null, options })).toMatchObject({ status: 'starting' });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    return h.host.launches.at(-1)!;
  };
  const OLDER_HOST = PEER_CAPABILITIES.engineHost.filter((name) => name !== ENGINE_ROUTE_MACHINE_CAPABILITY);

  it("seeds a new intent's route from the machine's default, beside the legacy field", async () => {
    const { intent } = await h.service.create({ projectId: null, location: null });
    expect(intent).toMatchObject({ route: 'machine', gateway: 'gateway' });
  });

  it('keeps a patched route beside the legacy field: an older client’s gateway moves the machine route with it', async () => {
    const id = await create();
    expect(await h.service.patch(id, { gateway: 'direct' })).toMatchObject({ route: 'direct', gateway: 'direct' });
    expect(await h.service.patch(id, { route: 'machine' })).toMatchObject({ route: 'machine', gateway: 'direct' });
    expect(await h.service.patch(id, { route: 'gateway' })).toMatchObject({ route: 'gateway', gateway: 'gateway' });
    // a patch naming both keeps them one: a non-machine route is the legacy field too (fix round, item 6)
    expect(await h.service.patch(id, { route: 'direct', gateway: 'gateway' })).toMatchObject({ route: 'direct', gateway: 'direct' });
    expect(await h.service.patch(id, { route: 'machine', gateway: 'gateway' })).toMatchObject({ route: 'machine', gateway: 'gateway' });
  });

  it('launches `machine` on a host that lists it, the legacy field the resolved base URL’s', async () => {
    userBaseUrl(RELAY);
    expect(await started(await create())).toMatchObject({ route: 'machine', gateway: 'gateway' });
    userBaseUrl(OTHER);
    expect(await started(await create())).toMatchObject({ route: 'machine', gateway: 'direct' });
  });

  describe('a host that predates the machine route', () => {
    beforeEach(() => {
      h.host.capabilities = OLDER_HOST;
    });

    it('launches the legacy gateway route, with no `route`, when the machine names the relay', async () => {
      userBaseUrl(RELAY);
      const spec = await started(await create());
      expect(spec.gateway).toBe('gateway');
      expect(spec).not.toHaveProperty('route');
    });

    it('launches the legacy direct route, with no `route`, when the machine names no base URL', async () => {
      const spec = await started(await create());
      expect(spec.gateway).toBe('direct');
      expect(spec).not.toHaveProperty('route');
    });

    it('refuses the start route-unsupported when the machine names another host, launching nothing', async () => {
      userBaseUrl(OTHER);
      const id = await create();
      expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_UNSUPPORTED });
      expect(ROUTE_UNSUPPORTED).toBe("This machine's engine host predates the machine route; restart MAWS there, or choose gateway or direct for this session.");
      expect(h.host.launches).toEqual([]);
      // an uncertain resolution is never taken for one of the two equivalent cases
      userBaseUrl(RELAY);
      projectSettings('{ not json');
      expect(await h.service.startSession(id, { message: null, options: {} })).toMatchObject({ status: 'invalid', field: 'route' });
      // gateway or direct chosen for the session launches as it always did
      expect(await started(id, { route: 'direct' })).toMatchObject({ gateway: 'direct' });
    });

    it('resumes a machine record on the legacy route where it reaches the same inference, and refuses it otherwise', async () => {
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x9a1), directory: h.work })).record;
      h.index.sessions.applyEngineStatus(record.appId, { gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown', route: 'machine', observed: { kind: 'login', baseUrl: null } } });
      const spec = await started(record.appId);
      expect(spec).toMatchObject({ gateway: 'direct', resume: { sessionId: sessionIdFor(0x9a1), fork: false } });
      expect(spec).not.toHaveProperty('route');
      h.host.table.clear();
      userBaseUrl(OTHER);
      expect(await h.service.startSession(record.appId, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: record.appId, field: 'route', message: ROUTE_UNSUPPORTED });
    });

    // fix round, item 1: the record keeps the route the session chose though the host it ran on carries none on the wire
    it('keeps the chosen machine route through a legacy launch, so a later resume is held to it', async () => {
      const id = await create();
      expect(await started(id)).toMatchObject({ gateway: 'direct' });
      h.index.sessions.applyEngineStatus(id, { gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown' } }); // the older host's verified status
      expect(h.index.sessions.get(id)?.gateway.route).toBe('machine');
      h.host.table.clear();
      userBaseUrl(OTHER);
      expect(await h.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_UNSUPPORTED });
      // an explicit choice still replaces it
      expect(await h.service.startSession(id, { message: null, options: { route: 'direct' } })).toMatchObject({ status: 'starting' });
      expect(await h.settled(id, 2)).toMatchObject({ phase: 'ready' }); // the resume's, after the start's
      expect(h.host.launches).toHaveLength(2);
      expect(h.host.launches[1]).toMatchObject({ gateway: 'direct', resume: { fork: false } });
      expect(h.index.sessions.get(id)?.gateway.route).toBe('direct');
    });

    // fix round, item 5: the legacy direct route deletes every gateway key, so no base URL is equivalent only where the
    // machine sets none of them
    it('refuses route-unsupported when the machine sets a gateway key without a base URL', async () => {
      writeFileSync(join(h.trust.configHome, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'machine-token' } }));
      const id = await create();
      expect(await h.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_UNSUPPORTED });
      expect(h.host.launches).toEqual([]);
      writeFileSync(join(h.trust.configHome, 'settings.json'), '{}');
      expect(await started(id)).toMatchObject({ gateway: 'direct' });
    });

    // reviewer-high fix wave: the global config the engine reads is the custom-OAuth one while
    // CLAUDE_CODE_CUSTOM_OAUTH_URL is set (and no legacy `.config.json` exists); its env sets a token or a base URL too
    it('reads the custom-OAuth global config: a token or a base URL there refuses route-unsupported', async () => {
      const oauth = await new SessionHarness({ settings: () => MACHINE, env: { CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://oauth.example.invalid' } }).start();
      try {
        oauth.host.capabilities = OLDER_HOST;
        const file = join(oauth.trust.configHome, '.claude-custom-oauth.json');
        const id = (await oauth.service.create({ projectId: null, location: { kind: 'directory', path: oauth.work } })).appSessionId;
        for (const env of [{ ANTHROPIC_AUTH_TOKEN: 'oauth-token' }, { ANTHROPIC_BASE_URL: OTHER }]) {
          writeFileSync(file, JSON.stringify({ env }));
          expect(await oauth.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_UNSUPPORTED });
        }
        expect(oauth.host.launches).toEqual([]);
      } finally {
        oauth.dispose();
      }
    });

    // the architect's fail-closed rule: a source the resolver does not model (here the server-delivered settings) leaves
    // the inference unknown, so an older host is refused rather than sent legacy direct
    it('refuses route-unsupported when server-delivered settings exist, with no base URL seen', async () => {
      writeFileSync(join(h.trust.configHome, 'remote-settings.json'), '{}');
      const id = await create();
      expect(await h.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_UNSUPPORTED });
      expect(h.host.launches).toEqual([]);
    });

    // fix round, item 3: an older host checks the relay on the legacy gateway route it is sent, so a start past the sheet
    // cannot work there and is not offered
    it('answers a dead relay with the refusal an older host would give, not a sheet it cannot pass', async () => {
      h.host.script = (spec) => (spec.gateway === 'gateway' && spec.route === undefined && !h.host.relay.ok ? { answer: { relay: h.host.relay } } : {});
      userBaseUrl(RELAY);
      h.host.relay = DOWN_RELAY;
      const id = await create();
      const refused = { status: 'invalid', appSessionId: id, field: 'route', message: ROUTE_RELAY_UNSUPPORTED };
      expect(await h.service.startSession(id, { message: null, options: {} })).toEqual(refused);
      expect(await h.service.startSession(id, { message: null, options: { startAnyway: true } })).toEqual(refused);
      expect(h.host.launches).toEqual([]);
      expect(ROUTE_RELAY_UNSUPPORTED).toBe("ClaudeUsage's relay isn't answering, and this machine's engine host predates the machine route, so it can't start past the relay check; wait for the relay, restart MAWS there, or choose direct for this session.");
      h.host.relay = OK_RELAY;
      expect(await started(id)).toMatchObject({ gateway: 'gateway' });
    });
  });

  describe('the advisory relay check', () => {
    it('shows the relay sheet when the machine names the relay and it does not answer, and starts anyway past it', async () => {
      userBaseUrl(RELAY);
      h.host.relay = DOWN_RELAY;
      const id = await create();
      expect(await h.service.startSession(id, { message: OK_MESSAGE, options: {} })).toMatchObject({ status: 'relay_unreachable', health: { ok: false } });
      expect(h.host.launches).toEqual([]);
      expect(intentFile(h, id)?.message).toEqual(OK_MESSAGE); // kept for the sheet's continuation
      expect(await h.service.startSession(id, { message: null, options: { startAnyway: true } })).toMatchObject({ status: 'starting' });
      await h.settled(id);
      expect(h.host.launches[0]).toMatchObject({ route: 'machine', gateway: 'gateway' });
    });

    it('checks nothing when the machine names another host, none, or cannot be resolved', async () => {
      h.host.relay = DOWN_RELAY;
      userBaseUrl(OTHER);
      await started(await create());
      writeFileSync(join(h.trust.configHome, 'settings.json'), '{}');
      await started(await create());
      userBaseUrl(RELAY);
      projectSettings('{ not json');
      await started(await create());
      expect(h.host.calledWith('engine.relayHealth')).toEqual([]);
      expect(h.host.launches.map((spec) => spec.route)).toEqual(['machine', 'machine', 'machine']);
    });

    // m9-5 (the architect's condition on m9-4's switch back, 3d768c25b): the switch stops the session, then starts it on
    // `{route: 'machine'}`; at a dead relay the start answers the sheet, and on Cancel nothing more is sent. The record's
    // route and observation are then exactly what they were before the switch (a gateway or Direct record observes
    // nothing: `observed` is the machine route's alone, so it stays absent), and a resume launches on the route it was on.
    it.each(['gateway', 'direct'] as const)('leaves a %s record as it was when the switch back meets a dead relay and is cancelled; a resume takes its route again', async (route) => {
      userBaseUrl(RELAY); // the machine's own settings name the relay
      const id = await create();
      await started(id, { route, trust: 'accepted' });
      // the engine verified it on that route: the host's status, as its gateway check writes it
      const live = h.host.table.get(id)!;
      h.host.table.set(id, { ...live, gateway: { ...live.gateway, mode: route, verified: route === 'gateway' ? 'routed' : 'direct', baseUrl: route === 'gateway' ? RELAY : null } });
      h.host.readyNow(id);
      await vi.waitFor(() => expect(h.index.sessions.get(id)?.gateway.routed).toBe(route === 'gateway'));
      const before = h.index.sessions.get(id)!.gateway;
      expect(before).toMatchObject({ route });
      expect(before).not.toHaveProperty('observed');

      // the switch: the stop, then the start on the machine's own route, which the dead relay answers with the sheet
      expect(await h.host.dispatch('engine-host', 'session.stop', { appSessionId: id, reason: 'stop' })).toMatchObject({ ok: true, value: { exited: true } });
      h.host.relay = DOWN_RELAY;
      const launched = h.host.launches.length;
      expect(await h.service.startSession(id, { message: null, options: { route: 'machine' } })).toMatchObject({ status: 'relay_unreachable', health: { ok: false } });
      await new Promise((resolve) => setTimeout(resolve, 50)); // the stop's status folded, whatever it would change
      expect(h.host.launches).toHaveLength(launched);
      expect(h.index.sessions.get(id)!.gateway, 'Cancel: the route and the observation as before the switch').toEqual(before);

      // Resume from the sidebar: no route asked, the record's own
      h.host.relay = OK_RELAY;
      expect(await h.service.startSession(id, { message: null, options: {} })).toMatchObject({ status: 'starting' });
      expect(await h.settled(id, 2)).toMatchObject({ phase: 'ready' });
      const resumed = h.host.launches.at(-1)!;
      expect(resumed).toMatchObject({ gateway: route, resume: { fork: false } });
      expect(resumed).not.toHaveProperty('route');
      expect(h.index.sessions.get(id)!.gateway.route).toBe(route);
    });

    it('resumes a machine record past the sheet too', async () => {
      userBaseUrl(RELAY);
      h.host.relay = DOWN_RELAY;
      const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x9a2), directory: h.work })).record;
      h.index.sessions.applyEngineStatus(record.appId, { gateway: { routed: true, baseUrl: RELAY, autoModeServer: 'unknown', route: 'machine', observed: { kind: 'claudeusage', baseUrl: RELAY } } });
      expect(await h.service.startSession(record.appId, { message: null, options: {} })).toMatchObject({ status: 'relay_unreachable' });
      expect(await started(record.appId, { startAnyway: true })).toMatchObject({ route: 'machine', gateway: 'gateway' });
    });
  });

  // fix round, item 4: a resume's requested model, the option's else the record's, is held to the same refusal
  it('refuses a resume on a gateway model once the machine no longer reaches ClaudeUsage', async () => {
    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x9a4), directory: h.work })).record;
    h.index.sessions.applyEngineStatus(record.appId, { model: { requested: 'claude/astra', resolved: 'claude/astra' }, gateway: { routed: true, baseUrl: RELAY, autoModeServer: 'unknown', route: 'machine', observed: { kind: 'claudeusage', baseUrl: RELAY } } });
    userBaseUrl(OTHER);
    expect(await h.service.startSession(record.appId, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: record.appId, field: 'model', message: machineRouteRefusal('claude/astra') });
    expect(await h.service.startSession(record.appId, { message: null, options: { model: 'claude/fable' } })).toEqual({ status: 'invalid', appSessionId: record.appId, field: 'model', message: machineRouteRefusal('claude/fable') });
    expect(h.host.launches).toEqual([]);
  });

  // fix round, item 2: a new worktree is judged by the project settings its branch tracks, read from the source
  // checkout at the branch's ref, not by the checkout's working tree and not as if it had none
  describe('a new worktree', () => {
    let repo: ScratchRepo;
    beforeEach(async () => {
      repo = await ScratchRepo.create({ sentinels: false });
      h.trustDirectory(repo.root, h.work);
    });
    afterEach(() => repo.dispose());

    const url = (value: string) => JSON.stringify({ env: { ANTHROPIC_BASE_URL: value } });
    const tracking = async (tracked: string, working: string, file = 'settings.json') => {
      await repo.fixture.write(`.claude/${file}`, url(tracked));
      await repo.git('add', '-f', `.claude/${file}`);
      await repo.git('commit', '-q', '-m', 'project settings');
      await repo.fixture.write(`.claude/${file}`, url(working));
    };
    const createIn = async (name: string) =>
      (await h.service.create({ projectId: null, location: { kind: 'newWorktree', repoRoot: repo.root, name, branch: { kind: 'new', name: `worktree-${name}`, base: 'HEAD' } } })).appSessionId;

    it('reads a tracked relay over the user’s other host: the relay sheet', async () => {
      await tracking(RELAY, OTHER);
      userBaseUrl(OTHER);
      h.host.relay = DOWN_RELAY;
      const id = await createIn('relay');
      expect(await h.service.startSession(id, { message: null, options: { trust: 'accepted' } })).toMatchObject({ status: 'relay_unreachable' });
      expect(existsSync(join(repo.root, '.claude', 'worktrees', 'relay'))).toBe(false);
    });

    it('reads a tracked other host over the user’s relay: a gateway model refused', async () => {
      await tracking(OTHER, RELAY);
      userBaseUrl(RELAY);
      const id = await createIn('other');
      await h.service.patch(id, { model: 'claude/astra' });
      expect(await h.service.startSession(id, { message: null, options: { trust: 'accepted' } })).toEqual({ status: 'invalid', appSessionId: id, field: 'model', message: machineRouteRefusal('claude/astra') });
      expect(existsSync(join(repo.root, '.claude', 'worktrees', 'other'))).toBe(false);
    });

    // round 2: the worktree reads its own `.claude/settings.local.json` beneath the main checkout's store, so a branch
    // that tracks one is judged on it (the main checkout's own file, the store over it, is gone from its working tree)
    it('reads a tracked local settings file naming another host: a gateway model refused', async () => {
      await tracking(OTHER, RELAY, 'settings.local.json');
      rmSync(repo.path('.claude/settings.local.json'));
      userBaseUrl(RELAY);
      const id = await createIn('local');
      await h.service.patch(id, { model: 'claude/astra' });
      expect(await h.service.startSession(id, { message: null, options: { trust: 'accepted' } })).toEqual({ status: 'invalid', appSessionId: id, field: 'model', message: machineRouteRefusal('claude/astra') });
    });

    // round 2: a retry whose checkout an earlier attempt made and kept is judged on that checkout as it stands
    it('judges a retained worktree on its own settings, not the base ref’s', async () => {
      await tracking(RELAY, RELAY);
      userBaseUrl(RELAY);
      h.host.script = () => ({ answer: { relay: DOWN_RELAY } }); // the host's relay answer: the worktree is kept for the retry
      const id = await createIn('kept');
      expect(await h.service.startSession(id, { message: null, options: { trust: 'accepted' } })).toMatchObject({ status: 'starting' });
      expect(await h.settled(id)).toMatchObject({ phase: 'failed' });
      const kept = join(repo.root, '.claude', 'worktrees', 'kept');
      expect(intentFile(h, id)?.progress.worktree).toMatchObject({ createdHere: true });
      writeFileSync(join(kept, '.claude', 'settings.json'), url(OTHER)); // the checkout's own, edited after the attempt
      h.host.script = () => ({});
      await h.service.patch(id, { model: 'claude/astra' });
      expect(await h.service.startSession(id, { message: null, options: { trust: 'accepted' } })).toEqual({ status: 'invalid', appSessionId: id, field: 'model', message: machineRouteRefusal('claude/astra') });
    });
  });

  it('refuses a gateway model on the machine route only where the machine does not reach ClaudeUsage', async () => {
    userBaseUrl(OTHER);
    const id = await create();
    await h.service.patch(id, { model: 'claude/astra' });
    expect(await h.service.startSession(id, { message: null, options: {} })).toEqual({ status: 'invalid', appSessionId: id, field: 'model', message: machineRouteRefusal('claude/astra') });
    userBaseUrl(RELAY);
    expect(await started(id)).toMatchObject({ route: 'machine', model: 'claude/astra' });
  });

  it('reads the route before the legacy field: a record’s, a fork’s source’s and the start’s option', async () => {
    const SID = sessionIdFor(0x9a3);
    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work })).record;
    h.index.sessions.applyEngineStatus(record.appId, { gateway: { routed: true, baseUrl: OTHER, autoModeServer: 'unknown', route: 'machine', observed: { kind: 'host', baseUrl: OTHER } } });
    h.writeTranscript(h.work, SID);
    const fork = await h.service.fork(record.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.at(-1)).toMatchObject({ route: 'machine' });
    // the relay card's Run direct (an older client's `gateway` option) moves a machine intent to direct
    const id = await create();
    expect(await started(id, { gateway: 'direct' })).toMatchObject({ gateway: 'direct' });
    expect(h.host.launches.at(-1)).not.toHaveProperty('route');
  });
});
