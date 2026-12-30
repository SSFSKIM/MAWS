// RW10 G8. The workstation's open goes over the named carrier. Peer RPC and
// signed project mail always go through the hub, including on the direct run.
// scripts/rw-life.sh builds and runs both directions in a Linux pool job.
// Or, on Linux with clean, built MAWS checkouts and clean doperpowers checkouts:
// RW_MAWS_PIN=... RW_OLD_ROOT=... RW_OLD_PIN=... RW_SMINOS_ROOT=... RW_SMINOS_PIN=... \
// RW_LIFE_OLD_ROOT=... RW_SMINOS_OLD_PIN=... pnpm exec playwright test -c e2e/rw.life.config.ts
import assert from 'node:assert/strict';
import { test } from '@playwright/test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withCleanup } from '../test/support/rw/paired';
import { replicated } from '../test/support/rw/peer-membership';
import { verifyPin } from '../test/support/rw/x2';
import { startLocalOrg } from './support/local-org';
import { isolated } from './support/rw/source';
import { Machine, read, until } from './support/rw/life-machine';
import { device, withoutAnswer } from './support/rw/life-wire';

type Host = { ref: string; start: boolean; online: boolean; ceiling: string; checkouts: { path: string; id: string }[] };
type Row = { session: string; machine: string; state: string; alias: string; cwd: string };
type Receipt = { outcome: string; request: string; session: string; alias: string; machine: string; cwd: string; project: string; address: string };
type Fate = { messages: { to: { alias: string; step: string }[] }[] };
const current = process.env.RW_SMINOS_ROOT!;
const older = process.env.RW_LIFE_OLD_ROOT!;

for (const carrier of ['direct', 'relay'] as const) test('RW10 G8: a peer’s life, ' + carrier, async () => {
  verifyPin(older, process.env.RW_SMINOS_OLD_PIN!);
  const start = performance.now();
  const mark = (what: string, since = start) => console.log(`RW_LIFE ${carrier} +${Math.round(performance.now() - start)}ms ${what} (${Math.round(performance.now() - since)}ms)`);
  await isolated(async (root, { buildRoot, oldRoot }) => withCleanup(async add => {
    assert(oldRoot && process.env.RW_SMINOS_OLD_PIN !== process.env.RW_SMINOS_PIN, 'the two prior builds are required');
    const oldSender = carrier === 'direct';
    mark(`MAWS ${process.env.RW_MAWS_PIN} sminos ${process.env.RW_SMINOS_PIN}; ${oldSender ? 'sender' : 'receiver'} starts at ${process.env.RW_OLD_PIN} / ${process.env.RW_SMINOS_OLD_PIN}`);
    const hub = await startLocalOrg(root);
    add(() => hub.stop());
    const dial = await device(root, hub);
    const a = await Machine.enroll(root, hub, 'sender', oldSender ? oldRoot : buildRoot, add);
    const b = await Machine.enroll(root, hub, 'receiver', oldSender ? buildRoot : oldRoot, add);
    assert.notEqual(a.daemon.welcome.build, b.daemon.welcome.build, 'old and new mawsd must be distinct builds');
    try {
      const allowTestJobs = ['daemon', 'policy', '--ceiling', 'auto', '--peer-rpc', 'on'];
      await a.ask(allowTestJobs);
      await a.up(oldSender ? older : current);
      await a.ask(['project', 'init', '--name', 'life', '--hub']);
      const project = JSON.parse(readFileSync(join(a.cwd, '.smns'), 'utf8')).project;
      const writer = await a.writer(add);
      const seen = async (from = a, to = b, caller = writer) => {
        const hosts: Host[] = JSON.parse(await from.ask(['env', '--json'], caller)).hosts;
        const it = hosts.find(h => h.ref === to.ref);
        return !!(it?.start && it.online && it.ceiling === 'auto' && it.checkouts.some(c => c.id === project && c.path === to.cwd));
      };
      assert(!await seen());
      await b.ask(allowTestJobs);
      writeFileSync(join(b.cwd, '.smns'), read(join(a.cwd, '.smns')));
      const appeared = performance.now();
      await b.up(oldSender ? current : older);
      const checkout = await b.daemon.request<{ org?: { smnsId: string } }>('session.projects.add', { directory: b.cwd });
      assert.equal(checkout.org?.smnsId, project);
      await until('ListEnv advertises a spawnable destination and the right checkout', seen, 20_000);
      mark('ListEnv after starting remote sminos', appeared);
      await until('signed caller imported on receiver', () => replicated(b, a, { engine: writer, project, cwd: a.cwd }, false));
      const rows = async () => JSON.parse(await a.ask(['list', '--project', 'life', '--json', '--all'], writer)) as Row[];
      const row = async (session: string) => (await rows()).find(r => r.session === session);
      const spawn = async (from: Machine, to: Machine, caller: string, alias: string, text: string, door?: string, lostTwice = false) => {
        const result = await from.ask(['spawn', '--thread', '--within', '100', '--host', to.machine, '--cwd', to.cwd, '--alias', alias, text], caller, door);
        let r: Receipt = JSON.parse(result);
        if (lostTwice) {
          assert.equal(r.outcome, 'unknown', result);
          const request = r.request;
          await from.ask(['thread-ack', request], caller);
          const op = 'thread-' + request;
          await until('query the held spawn without a second dispatch', async () => {
            const { operations } = JSON.parse(await from.ask(['peer-result', '--json', op], caller));
            assert.equal(operations.length, 1);
            assert.equal(operations[0].id, op);
            assert.equal(operations[0].targetRef, to.ref);
            r = { ...operations[0], request };
            return r.outcome !== 'unknown';
          }, 15_000);
          mark('held spawn recovered after losing both the reply and its first query');
        }
        assert.equal(r.outcome, 'started', result);
        assert(r.cwd === to.cwd && r.project === project && r.alias === alias && r.machine === to.machine);
        assert.equal(r.address, '@' + project + '/' + r.session.slice(0, 8));
        if (!lostTwice) await from.ask(['thread-ack', r.request], caller);
        return r;
      };
      const pressure = async (from: Machine, to: Machine, caller: string) => {
        const hold = join(to.state, 'hold');
        const waiting = join(to.state, 'waiting');
        writeFileSync(hold, '');
        // On the upgraded pair lose both the held action's reply and the
        // automatic query. The caller must be able to ask by ID later.
        const other = (door?: string) => spawn(from, to, caller, 'other-' + to.machine, 'hold-another-call', door, !!door);
        const beside = from === a ? withoutAnswer(from, to, other, true) : other();
        const release = async () => {
          rmSync(hold, { force: true });
          await beside;
        };
        add(release);
        await Promise.race([until('overlapping spawn reached engine', () => existsSync(waiting)), beside]);
        assert(existsSync(waiting));
        return async () => {
          assert(existsSync(waiting), 'unrelated spawn ended before the foreground work');
          await release();
        };
      };

      // A machine has only one spawn lane. Hold a reciprocal call before the
      // first spawn; after the update hold a spawn on the very same machine.
      await a.daemon.request('session.projects.add', { directory: a.cwd });
      const nearby = await b.writer(add, 'nearby');
      await until('reverse destination and caller', async () => await seen(b, a, nearby) &&
        replicated(a, b, { engine: nearby, project, cwd: b.cwd }, false));
      const firstPressure = await pressure(b, a, nearby);
      const invoke = performance.now();
      const launch = 'life-launch-marker';
      const seat = await withoutAnswer(a, b, door => spawn(a, b, writer, 'reader', launch, door));
      mark('spawn answered after a lost reply', invoke);
      const { session, address } = seat;
      const pid = () => {
        const held = Number(read(join(b.state, 'owned', session)).split(' ')[0]);
        if (!held || !existsSync(join(b.state, 'ready', held + '.inbox'))) return 0;
        const record = JSON.parse(read(join(b.daemon.claudeConfigDir, 'sessions', held + '.json')));
        assert(record.sessionId === session && record.pid === held && record.cwd === b.cwd);
        return held;
      };
      const original = pid();
      assert(original > 0);
      mark('spawn to confirmed running holder', invoke);
      await until('the exact remote row at the writer', async () => {
        const r = await row(session);
        return r?.alias === seat.alias && r.machine === b.machine && r.cwd === b.cwd;
      });
      assert(replicated(a, b, { engine: session, project, cwd: b.cwd, alias: seat.alias }, true));
      mark('spawn to signed membership and AgentRegistry row', invoke);
      const watch = async (text: string, supportsWake = true) => {
        const client = await dial(b, carrier, add);
        assert.equal(client.supportsWake, supportsWake);
        await until('signed hub listing', () => client.listed(session, project));
        const open = performance.now();
        const snapshot = await client.open(session);
        assert(snapshot.rows.some(r => r.sessionId === session && JSON.stringify(r).includes(text)), JSON.stringify(snapshot).slice(0, 1500));
        assert(snapshot.presence.bridge, 'expected the running session’s real bridge');
        mark('subscribe to bridge snapshot containing ' + text, open);
      };
      await watch(launch, oldSender);
      mark('spawn to first words in a signed-in viewer', invoke);
      const tell = async (text: string) => {
        const out = JSON.parse(await a.ask(['say', '--to', address, '--json', text], writer));
        return 'life/' + out.recorded[0].ref;
      };
      const fate = async (ref: string, step: string) => {
        const result: Fate = JSON.parse(await a.ask(['fate', ref, '--json'], writer));
        return result.messages.some(m => m.to.some(r => r.alias === seat.alias && r.step === step));
      };
      const answer = async (ref: string, text: string) => {
        await b.ask(['say', '--to', '@' + writer.slice(0, 8), text], session);
        await until('reply at sender and sender told answered', async () =>
          read(a.transcript(writer)).includes(text) && await fate(ref, 'answered'));
      };
      const question = 'life-first-question';
      const askAt = performance.now();
      const first = await tell(question);
      await until('actual words at receiver', () => read(b.transcript(session)).includes(question));
      mark('say to words at receiver', askAt);
      await until('first entry at sender', () => fate(first, 'entered'));
      mark('say to reported entry', askAt);
      await answer(first, 'life-first-answer');
      mark('say to signed answer in writer transcript', askAt);

      await firstPressure();
      const updated = oldSender ? a : b;
      const restarted = oldSender ? b : a;
      await updated.down();
      await updated.up(current);
      await updated.upgrade(buildRoot);
      await restarted.down();
      await restarted.up(current);
      await restarted.upgrade(buildRoot);
      await until('ready again after upgrades', seen);
      assert.equal(pid(), original);
      mark('upgraded ' + updated.machine + ' and restarted ' + restarted.machine + ', both services');

      const journal = JSON.parse(await a.ask(['peer-result', '--json', 'thread-' + seat.request], writer)).operations;
      assert.equal(journal.length, 1);
      assert.equal(journal[0].session, session);
      assert.equal(journal[0].outcome, 'started');
      assert.equal(journal[0].targetRef, b.ref);
      const secondPressure = await pressure(a, b, writer);
      const stop = async (mode: 'halt' | 'retire') => {
        const before = performance.now();
        await withoutAnswer(a, b, door => a.ask(['stop-thread', '--mode', mode, address], writer, door));
        assert(!pid());
        mark(mode + ' and query after lost reply beside spawn', before);
      };
      await watch(question);
      await stop('halt');
      await until('stopped at the writer', async () => (await row(session))?.state === 'stopped');
      const wakeAt = performance.now();
      const wake = 'life-wake-marker';
      const ref = await tell(wake);
      await until('same conversation running under a new pid', () => pid() > 0 && pid() !== original);
      mark('wake message to new holder', wakeAt);
      await until('actual wake words at receiver', () => read(b.transcript(session)).includes(wake));
      mark('wake message to words in the conversation', wakeAt);
      await until('wake entered', () => fate(ref, 'entered'));
      await answer(ref, 'life-awake-answer');
      mark('wake message to answer at writer', wakeAt);
      await watch(wake);
      const awake = pid();
      await stop('halt');
      const client = await dial(b, carrier, add);
      const stopped = async () => {
        const { presence } = await client.open(session);
        assert.equal(presence.record, null);
        assert.equal(presence.wake, true);
      };
      await stopped();
      const pressed = performance.now();
      const owner = 'life-owner-marker';
      const op = await client.wake(session, owner);
      const recovery = dial(b, carrier, add);
      const [, , uuid] = await Promise.all([
        until('a new holder from the human press', () => pid() > 0 && pid() !== awake, 25_000)
          .then(() => mark('owner press to new holder', pressed)),
        until('owner words on the machine', () => read(b.transcript(session)).includes(owner))
          .then(() => mark('owner press to words in target transcript', pressed)),
        recovery.then(peer => peer.recover(op)).then(id => { mark('owner press to queried entry', pressed); return id; }),
      ]);
      const peer = await recovery;
      const snapshot = await peer.open(session);
      assert(snapshot.rows.some(r => r.uuid === uuid && r.sessionId === session && JSON.stringify(r).includes(owner)));
      mark('owner press to words in remote snapshot', pressed);
      await b.personStops(session);
      await stopped();
      const refused = 'life-must-not-enter';
      await peer.recover(await client.wake(session, refused), 'stopped');
      assert(!pid());
      const resume = 'life-resume-marker';
      const again = performance.now();
      const resumed = await peer.recover(await client.wake(session, resume, true));
      assert(pid() && (await peer.open(session)).rows.some(r => r.uuid === resumed && JSON.stringify(r).includes(resume)));
      mark('explicit Resume & send to words after a refused plain send', again);
      // Local control: the other writer on B asks the same stopped seat
      // under the same pressure. Compare the local and remote say paths.
      const previous = pid();
      await b.ask(['halt', '@reader'], nearby);
      assert(!pid());
      const local = 'life-nearby-marker';
      const here = performance.now();
      await Promise.all([
        b.ask(['say', '--to', address, '--json', local], nearby),
        until('local wake', () => pid() > 0 && pid() !== previous)
          .then(() => mark('local message to new holder', here)),
        until('local words', () => read(b.transcript(session)).includes(local))
          .then(() => mark('local message to words in the conversation', here)),
      ]);
      await stop('retire');
      assert(!read(b.transcript(session)).includes(refused));
      for (const text of [launch, question, wake, owner, resume, local]) {
        const prompts = read(b.transcript(session)).split('\n').filter(line => line.includes(text) && JSON.parse(line).type === 'user');
        assert.equal(prompts.length, 1, text);
      }
      // The competing launch is still outside the engine. One launch
      // and four resumes, no extra job and never a prompt on --resume.
      const calls = read(join(b.state, 'calls.log')).trim().split('\n')
        .map(line => JSON.parse(line).argv as string[]).filter(argv => argv.includes('--bg'));
      assert.equal(calls.length, 5);
      assert(calls[0].at(-1)?.includes(launch));
      assert(calls.slice(1).every(argv => argv[1] === '--resume' && argv[2] === session));
      assert(!read(join(b.state, 'violations')));
      await until('retired at the writer', async () => {
        const r = await row(session);
        return !r || r.state === 'retired';
      });
      await secondPressure();
      mark('retired; unrelated spawn also succeeded');
    } catch (error) {
      console.log('RW_LIFE diagnostics', read(join(b.state, 'helper.err')).slice(-1500), read(join(b.daemon.sminosHome, 'daemon.log')).slice(-1500), b.daemon.log().slice(-1100));
      throw error;
    }
  }));
  mark('pass');
});
