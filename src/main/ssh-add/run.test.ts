// The run (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5,
// §11's table, A19, A28 to A30, A34, A36 and §12's enrollment rows; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). The real enrollment and the real state signer over a fake hub,
// their confirmation composed as main composes it, with a machine scripted per case (run.fake.ts).
import { generateSigningKey, keyId } from '../../../apps/org-protocol/src/index.ts';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SshAddStatusSchema } from '@shared/ipc/schema/ssh';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { APP, factsOf, harness, HUB, MANIFEST, newRef, ORG, OTHER_WINDOW, WINDOW, type Harness } from './run.fake';
import { updateOffered } from './links';
import { CANDIDATE_MS, prefillName, RECONCILE_MS, TargetRefused } from './run';
import { SshTimeout } from '../ssh';
import { machineFailure, type MachineFacts } from './types';
import { probeMachine } from './probe';

vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('no system prompt in the suites')) } }));

const harnesses: Harness[] = [];
afterEach(() => harnesses.splice(0).forEach((h) => h.cleanup()));
async function world(options: Parameters<typeof harness>[0] = {}): Promise<Harness> {
  const h = await harness(options);
  harnesses.push(h);
  return h;
}

const ADD = (alias = 'build-box') => ({ target: { alias }, purpose: 'add' as const });
/** A head that lists `ref` under `name` (with its name bound), by `pub` or a key of its own. */
async function listed(h: Harness, name: string, ref: string, pub?: string): Promise<void> {
  const key = pub ?? (await generateSigningKey()).pub;
  await h.moveHead((s) => {
    s.machines.push({ name, ref, pub: key, owners: [h.members.OWNER] });
    if (!s.machineNames.some((n) => n.ref === ref)) s.machineNames.push({ name, ref });
  });
}

const step = (h: Harness) => h.run.status()?.step ?? null;

/** A run started for `alias` and brought to its name step. */
async function ready(h: Harness, alias = 'build-box'): Promise<number> {
  const started = await h.run.start(ADD(alias), WINDOW);
  if (!started.ok) throw new Error(`refused: ${JSON.stringify(started)}`);
  await h.until(() => step(h) === 'ready' || step(h) === 'failed' || step(h) === 'done', 'the name step');
  return started.run;
}

/** On to the approval: Install (or Enroll) pressed with `name`. */
async function pressed(h: Harness, run: number, name = 'build-box') {
  expect(await h.run.install({ run, name })).toEqual({ ok: true });
}

const settled = (h: Harness) => h.until(() => step(h) === 'done' || step(h) === 'failed' || (step(h) === 'approving' && h.run.status()?.approval === 'cancelled'), 'the run to settle');

/** The code the enrollment minted, from the bytes written to the enroll channel's stdin. */
const enrollRan = (h: Harness) => h.session?.ran.filter((r) => r.command.includes("'enroll'")) ?? [];

/** Every text the run let out: each status published, a fresh one, and every log line. */
const outward = (h: Harness) => [...h.statuses.map((s) => JSON.stringify(s)), JSON.stringify(h.run.status()), ...h.logs];

describe('§11: the run, step by step', () => {
  it('connecting → checking → ready; Install → installing → enrolling → approving → done, with one confirmation and one Touch ID', async () => {
    const h = await world({ machine: { claude: false } });
    const run = await ready(h);
    expect(h.status()).toMatchObject({ step: 'ready', host: 'build-box', purpose: 'add', target: { alias: 'build-box' }, ready: { platform: 'linux', installs: true, name: 'build-box', nameLocked: false, claude: false } });
    expect(h.status().steps.map((s) => s.id)).toEqual(['connecting', 'checking', 'installing', 'enrolling', 'approving', 'done']);
    expect(h.installs).toBe(0); // nothing is copied before the press (A9)
    expect(h.dialogs).toBe(0);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added', name: 'build-box', synced: true, claude: false }, keys: { name: 'build-box', ref: h.machine.ref } });
    expect(h.status().steps.every((s) => s.state === 'done')).toBe(true);
    expect(h.dialogs).toBe(1);
    expect(h.touchIds).toHaveLength(1);
    expect(h.held.head().state.machines.find((m) => m.ref === h.machine.ref)).toMatchObject({ name: 'build-box', owners: [h.members.OWNER] });
    expect(h.opens[0]!.closed).toBe(true);
    // the link recorded, with the mawsd this build installed
    expect(h.links.read(null)).toEqual([{ ref: h.machine.ref, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: { sha: APP.sha, stands: 'same', against: APP.sha } }]);
    for (const status of h.statuses) SshAddStatusSchema.parse(status);
  });

  it('a Claude Code lookup that did not finish is not "not installed": no install note, and the reason in the log', async () => {
    const h = await world({ machine: { claude: null } });
    const run = await ready(h);
    expect(h.status().ready).toMatchObject({ claude: true });
    expect(h.logs.some((line) => line.includes("the login shell's Claude Code lookup did not finish"))).toBe(true);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added', claude: true } });
  });

  it('a run that fails after a Claude Code lookup that did not finish says so in its Technical details', async () => {
    const h = await world({ machine: { claude: null, os: 'Linux', arch: 'riscv64' } });
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'unsupported' } });
    expect(h.status().failure!.technical).toContain('couldn’t tell whether Claude Code is installed');
    const known = await world({ machine: { os: 'Linux', arch: 'riscv64' } });
    await ready(known);
    expect(known.status().failure!.technical, 'a lookup that finished adds nothing').not.toContain('Claude Code');
  });

  it('a Mac that runs MAWS: Connecting, Checking, Enrolling, Approve, Done, nothing copied', async () => {
    const h = await world({ machine: { os: 'Darwin', arch: 'arm64', wrapper: true, running: true } });
    const run = await ready(h);
    expect(h.status()).toMatchObject({ ready: { platform: 'darwin', installs: false } });
    expect(h.status().steps.map((s) => s.id)).toEqual(['connecting', 'checking', 'enrolling', 'approving', 'done']);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added' } });
    expect(h.installs).toBe(0);
    expect(h.links.read(null)).toEqual([{ ref: h.machine.ref, host: { alias: 'build-box' }, platform: 'darwin', arch: 'arm64', mawsd: null }]);
  });

  it('connecting: ssh asks, the answer goes to the helper; a cancel ends it `cancelled`, a first contact `host-key-refused` naming its origin', async () => {
    const h = await world();
    h.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
    const started = await h.run.start(ADD(), WINDOW);
    await h.until(() => h.run.status()?.prompt !== null, 'the question');
    const prompt = h.status().prompt!;
    expect(prompt).toMatchObject({ kind: 'password', id: expect.any(Number) });
    h.run.answer({ run: started.ok ? started.run : 0, prompt: prompt.id, answer: 'hunter2' });
    await h.until(() => step(h) === 'ready', 'the name step');
    expect(h.answers).toEqual(['hunter2']);
    expect(outward(h).some((text) => text.includes('hunter2'))).toBe(false);

    for (const [question, reason, origin] of [
      [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }, 'cancelled', undefined],
      [{ kind: 'host-key', origin: { kind: 'host', host: 'jump-1', destination: false }, keyType: 'ED25519', fingerprint: 'SHA256:x', kept: null, text: 'The authenticity…' }, 'host-key-refused', 'jump-1'],
    ] as const) {
      const g = await world();
      g.questions = [question];
      const s = await g.run.start(ADD(), WINDOW);
      await g.until(() => g.run.status()?.prompt !== null, 'the question');
      g.run.answer({ run: s.ok ? s.run : 0, prompt: g.status().prompt!.id, answer: null });
      await g.until(() => step(g) === 'failed', 'the failure');
      expect(g.status().failure).toMatchObject({ reason, step: 'connecting', left: null, ...(origin === undefined ? {} : { values: { origin } }) });
      expect(g.status().failure!.technical, 'Acceptance 14: never empty').not.toBe('');
    }
  });

  // A15: what the machine prints after an answer was given can carry it back (a login script that echoes it, a sudo
  // prompt's reply in an error): no failure, Technical details or log line holds an answer given on the run
  it('an answer given on the run is in no failure, Technical details or log line, whatever the machine printed back', async () => {
    const SECRET = 'correct-horse-7';
    const signedIn = async (machine: NonNullable<Parameters<typeof world>[0]>['machine'] = {}) => {
      const h = await world({ machine });
      h.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
      const started = await h.run.start(ADD(), WINDOW);
      await h.until(() => h.run.status()?.prompt !== null, 'the question');
      h.run.answer({ run: started.ok ? started.run : 0, prompt: h.status().prompt!.id, answer: SECRET });
      await h.until(() => step(h) === 'ready' || step(h) === 'failed', 'the check');
      return { h, run: started.ok ? started.run : 0 };
    };
    const clean = (h: Harness) => {
      expect(outward(h).filter((text) => text.includes(SECRET))).toEqual([]);
      expect(h.logs.length).toBeGreaterThan(0);
    };
    // the check's facts, refused with what the machine said
    const refused = await signedIn({ arch: `armv7l-${SECRET}` });
    expect(refused.h.status().failure).toMatchObject({ reason: 'unsupported', values: { arch: expect.stringContaining('armv7l-') } });
    clean(refused.h);
    // the install's failure text
    const failing = await signedIn();
    failing.h.installAnswer = async () => {
      throw machineFailure('install', {}, `sudo: a password is required\n${SECRET}\n`);
    };
    await pressed(failing.h, failing.run);
    await settled(failing.h);
    expect(failing.h.status().failure).toMatchObject({ reason: 'install', technical: expect.stringContaining('a password is required') });
    clean(failing.h);
    // the upload directory left, under a home the machine reported
    const left = await signedIn();
    left.h.installAnswer = async (m) => {
      Object.assign(m, { wrapper: true, running: true, installed: { state: 'identified', identity: APP } });
      return { change: 'installed', release: MANIFEST.packs['linux-x64'].release, leftover: `/home/${SECRET}/.local/share/maws/mawsd/upload/x` as never };
    };
    await pressed(left.h, left.run);
    await settled(left.h);
    expect(left.h.logs.some((line) => line.includes('upload directory'))).toBe(true);
    clean(left.h);
  });

  // A15: the machine's output is scrubbed as it arrives, before a reader clips it to its last 4000 characters or reads it
  // as JSON, so an answer cut in two by the clip, or echoed JSON-escaped, leaves no part of itself
  it('an answer the machine echoes is taken out before any clip or JSON: one straddling the 4000-character cut, one with a quote and a backslash', async () => {
    for (const [secret, echoed] of [
      ['correct-horse-staple-77', (s: string) => `${'x'.repeat(5_000)}${s}${'y'.repeat(3_990)}`],
      ['pa"ss\\word-99', (s: string) => `{"reply":${JSON.stringify(s)}} and raw ${s}`],
    ] as const) {
      const h = await world();
      h.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
      h.probeWith = probeMachine;
      h.commands = (command) => (command === 'sh' ? { code: 1, stderr: echoed(secret) } : null);
      const started = await h.run.start(ADD(), WINDOW);
      await h.until(() => h.run.status()?.prompt !== null, 'the question');
      h.run.answer({ run: started.ok ? started.run : 0, prompt: h.status().prompt!.id, answer: secret });
      await h.until(() => step(h) === 'failed', 'the check');
      const said = [h.status().failure!.technical, ...Object.values(h.status().failure!.values), ...h.logs, ...outward(h)];
      const escaped = JSON.stringify(secret).slice(1, -1);
      for (const part of [secret, escaped, secret.slice(0, 10), secret.slice(-10), escaped.slice(-10)]) expect(said.filter((text) => text.includes(part)), part).toEqual([]);
      expect(h.status().failure!.technical).toContain('an answer]'); // the clip may cut the mark, never the answer
    }
  });

  it('an answer that is part of a real path leaves the parse alone: the facts read the bytes, only the diagnostic is scrubbed', async () => {
    const h = await world();
    h.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
    const profile = '/home/probe/work/.config/MAWS';
    let seen: MachineFacts | null = null;
    h.probeWith = async (session, redact) => (seen = await probeMachine(session, redact));
    h.commands = (command) => {
      if (command === 'sh') return { code: 0, stdout: ['os=Linux', 'arch=x86_64', 'user=probe', 'home=/home/probe/work', 'home_writable=yes', `profile=${profile}`, `wrapper=${profile}/mawsd/bin/mawsd`, 'claude=yes', ''].join('\n') };
      if (command.includes("'status'")) return { code: 1, stderr: `cannot read ${profile}/mawsd.json\n` };
      return null;
    };
    const started = await h.run.start(ADD(), WINDOW);
    await h.until(() => h.run.status()?.prompt !== null, 'the question');
    h.run.answer({ run: started.ok ? started.run : 0, prompt: h.status().prompt!.id, answer: 'work' });
    await h.until(() => seen !== null, 'the check');
    expect(seen!).toMatchObject({ home: '/home/probe/work', profile, wrapper: `${profile}/mawsd/bin/mawsd` });
    expect(seen!.diagnostic).toContain('/home/probe/[an answer]/.config/MAWS/mawsd.json');
    expect(seen!.diagnostic).not.toContain('work');
  });

  // A15: the raw facts can carry what the machine reflected; once the run is terminal the published status is all it keeps
  it('keeps no raw facts once the run has ended, failed or done: only the published status stays', async () => {
    setFlagsFromString('--expose_gc');
    const gc = runInNewContext('gc') as () => void;
    for (const [machine, end] of [[{ arch: 'armv7l' }, 'failed'], [{}, 'done']] as const) {
      const h = await world({ machine });
      const read: Array<WeakRef<object>> = [];
      h.probeWith = async () => {
        const facts = factsOf(h.machine, h.machine.key === null ? null : await keyId(h.machine.key.pub));
        read.push(new WeakRef(facts));
        return facts;
      };
      const run = await ready(h);
      if (end === 'done') {
        await pressed(h, run);
        await settled(h);
      }
      expect(step(h)).toBe(end);
      await new Promise((resolve) => setTimeout(resolve, 20));
      gc();
      expect(read.length).toBeGreaterThan(0);
      expect(read.map((ref) => ref.deref() === undefined), end).toEqual(read.map(() => true));
      expect(h.status().step).toBe(end); // the status stands
    }
  });

  it('connecting: ssh exits, and the run fails by what it said; a fresh status marks the failed step', async () => {
    const h = await world();
    h.openFailure = { reason: 'auth', technical: 'Permission denied (publickey).' };
    await h.run.start(ADD(), WINDOW);
    await h.until(() => step(h) === 'failed', 'the failure');
    expect(h.run.status()).toMatchObject({ failure: { reason: 'auth', step: 'connecting', technical: 'Permission denied (publickey).', left: null } });
    expect(h.status().steps.slice(0, 2)).toEqual([{ id: 'connecting', state: 'failed' }, { id: 'checking', state: 'waiting' }]);
  });

  it("connecting: a changed host key names the entry ssh checked, from ssh's own lines, not the alias", async () => {
    // OpenSSH's warning for an alias whose HostName and Port lead elsewhere, its known_hosts set in the config
    const warning = [
      'Add correct host key in /scratch/custom_known_hosts to get rid of this message.',
      'Offending ED25519 key in /scratch/custom_known_hosts:7',
      'Host key for [build-box.example]:2222 has changed and you have requested strict checking.',
      'Host key verification failed.',
    ].join('\n');
    const h = await world();
    h.openFailure = { reason: 'host-key-changed', technical: warning };
    await h.run.start(ADD(), WINDOW);
    await h.until(() => step(h) === 'failed', 'the failure');
    expect(h.status().failure).toMatchObject({ reason: 'host-key-changed', values: { hostname: '[build-box.example]:2222', file: '/scratch/custom_known_hosts' } });
    // where ssh's text does not name both (cut to the matched words after an answer, A15, or with no Offending line),
    // nothing is guessed: no entry, no file, and the sheet shows no command
    for (const technical of ['REMOTE HOST IDENTIFICATION HAS CHANGED', warning.split('\n').filter((line) => !line.startsWith('Offending')).join('\n')]) {
      const g = await world();
      g.openFailure = { reason: 'host-key-changed', technical };
      await g.run.start(ADD(), WINDOW);
      await g.until(() => step(g) === 'failed', 'the failure');
      expect(g.status().failure!.values).toEqual({});
    }
  });

  it('checking: the facts refuse (A18), the failed step marked and the earlier ones done', async () => {
    for (const [machine, reason] of [
      [{ os: 'Darwin', arch: 'arm64', wrapper: false }, 'mac-no-maws'],
      [{ os: 'Darwin', arch: 'arm64', wrapper: true, running: false }, 'mac-not-running'],
      [{ os: 'Linux', arch: 'riscv64' }, 'unsupported'],
    ] as const) {
      const h = await world({ machine });
      await ready(h);
      expect(h.status()).toMatchObject({ step: 'failed', failure: { reason, step: 'checking' } });
      expect(h.status().steps.slice(0, 2)).toEqual([{ id: 'connecting', state: 'done' }, { id: 'checking', state: 'failed' }]);
      expect(h.opens[0]!.closed).toBe(true);
    }
  });

  it('installing: Cancel ends `install-stopped`, and the sheet stays until it is closed again', async () => {
    const h = await world();
    const run = await ready(h);
    h.installHangs = true;
    await pressed(h, run);
    await h.until(() => h.installs === 1, 'the install');
    await h.run.cancel({ run });
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'install-stopped', step: 'installing', technical: 'install-stopped · installing', left: null } });
    expect(h.opens[0]!.closed).toBe(true);
    await h.run.cancel({ run });
    expect(h.run.status()).toBeNull();
  });

  it('installing: an install refusing a newer mawsd moves an add whose mawsd runs on to enrolling; one that does not run fails', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: { sha: 'c'.repeat(40), order: 100 } } } });
    h.installAnswer = async () => {
      throw { reason: 'newer', values: {}, technical: 'another Mac installed a newer one' };
    };
    const run = await ready(h);
    expect(h.status().ready).toMatchObject({ installs: true });
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added' } });

    const g = await world();
    g.installAnswer = async () => {
      throw { reason: 'newer', values: {}, technical: 'newer' };
    };
    const second = await ready(g);
    await pressed(g, second);
    await settled(g);
    expect(g.status()).toMatchObject({ step: 'failed', failure: { reason: 'newer', step: 'installing' } });
  });

  it('a cancel at each step before the code leaves no master, no enrollment, and drops the run', async () => {
    // connecting, a question open
    const a = await world();
    a.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
    const ra = await a.run.start(ADD(), WINDOW);
    await a.until(() => a.run.status()?.prompt !== null, 'the question');
    await a.run.cancel({ run: ra.ok ? ra.run : 0 });
    expect(a.run.status()).toBeNull();
    expect(a.answers).toEqual([null]);
    // connecting, the opening hanging
    const b = await world();
    b.openHangs = true;
    const rb = await b.run.start(ADD(), WINDOW);
    await b.until(() => b.opens.length === 1, 'the opening');
    await b.run.cancel({ run: rb.ok ? rb.run : 0 });
    expect(b.run.status()).toBeNull();
    // ready
    const c = await world();
    const rc = await ready(c);
    await c.run.cancel({ run: rc });
    expect(c.run.status()).toBeNull();
    expect(c.opens[0]!.closed).toBe(true);
    for (const h of [a, b, c]) {
      expect(h.enrollment.status()).toBeNull();
      expect(h.hub.mints).toEqual([]);
    }
  });

  it('the connection dropping before the approval fails the run `connection-lost`', async () => {
    const h = await world();
    await ready(h);
    (h.session as unknown as { drop(): void }).drop();
    await h.until(() => step(h) === 'failed', 'the failure');
    expect(h.status().failure).toMatchObject({ reason: 'connection-lost', left: null });
  });
});

describe('quit: the app closing is final (§11)', () => {
  /** A gate the test opens; `open` says whether it was. */
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { opened, open, wait: () => opened };
  };
  const joined = async (closing: Promise<void>): Promise<boolean> => Promise.race([closing.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 30))]);

  it('joins an opening still connecting: quit is done only once the aborted opening has torn itself down', async () => {
    const h = await world();
    h.openHangs = true;
    const teardown = gate();
    let tornDown = false;
    h.openTeardown = async () => {
      await teardown.wait();
      tornDown = true;
    };
    await h.run.start(ADD(), WINDOW);
    await h.until(() => h.opens.length === 1, 'the opening');
    const closing = h.run.close();
    expect(await joined(closing)).toBe(false);
    teardown.open();
    await closing;
    expect(tornDown).toBe(true);
  });

  it("joins a run's own close after it ended: a failed run's master is closed before quit is done", async () => {
    const h = await world();
    await ready(h);
    const teardown = gate();
    h.closeTeardown = teardown.wait;
    (h.session as unknown as { drop(): void }).drop();
    await h.until(() => step(h) === 'failed', 'the failure');
    const closing = h.run.close();
    expect(await joined(closing)).toBe(false);
    teardown.open();
    await closing;
    expect(h.opens[0]!.closed).toBe(true);
  });

  it('an update admitted while the app closes opens nothing', async () => {
    const h = await world();
    Object.assign(h.machine, { wrapper: true, running: true, installed: { state: 'identified', identity: { sha: 'c'.repeat(40), order: 100 } } });
    await listed(h, 'build-box', h.machine.ref);
    h.links.record({ ref: h.machine.ref, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: null });
    const head = h.port.head.bind(h.port);
    const read = gate();
    h.port.head = async () => {
      await read.wait();
      return head();
    };
    const started = h.run.start({ machine: h.machine.ref, purpose: 'update' }, WINDOW);
    await h.run.close();
    read.open();
    expect(await started).toMatchObject({ ok: false, reason: 'busy' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.opens).toEqual([]);
    expect(h.run.status()).toBeNull();
  });
});

describe('before SSH (§11): may this Mac enroll, asked before anything connects', () => {
  it('a member who is not an admin, and a signed state still waiting, are refused before any process starts', async () => {
    const h = await world();
    h.self = { member: h.members.BEA, device: 'dev-bea' };
    expect(await h.run.start(ADD(), WINDOW)).toMatchObject({ ok: false, reason: 'not-admin' });
    expect(h.opens).toEqual([]);
    h.self = { member: h.members.OWNER, device: 'dev-app' };
    h.online = false;
    await h.signer.sign({ summary: 'no change', lines: [], apply: () => {} }); // kept, and not posted: pending
    h.online = true;
    expect(h.signer.pending()).not.toBeNull();
    expect(await h.run.start(ADD(), WINDOW)).toMatchObject({ ok: false, reason: 'sign-pending' });
    expect(h.opens).toEqual([]);
  });

  it('a typed IP address connects and reaches the name step with an empty name; a typed option is refused', async () => {
    const h = await world();
    const started = await h.run.start({ target: { typed: 'dev@192.0.2.7:2222' }, purpose: 'add' }, WINDOW);
    expect(started.ok).toBe(true);
    await h.until(() => step(h) === 'ready', 'the name step');
    expect(h.status()).toMatchObject({ host: 'dev@192.0.2.7:2222', target: { typed: 'dev@192.0.2.7:2222' }, ready: { name: '' } });
    expect(h.opens[0]!.target).toEqual({ kind: 'typed', user: 'dev', host: '192.0.2.7', port: 2222 });
    const g = await world();
    await expect(g.run.start({ target: { typed: '-oProxyCommand=x' }, purpose: 'add' }, WINDOW)).rejects.toBeInstanceOf(TargetRefused);
    await expect(g.run.start({ target: { alias: '-oProxyCommand=x' }, purpose: 'add' }, WINDOW)).rejects.toBeInstanceOf(TargetRefused);
    expect(g.opens).toEqual([]);
  });

  it('a name refused at the name step holds the run at ready; a ref the org binds is prefilled and locked', async () => {
    const h = await world();
    const run = await ready(h);
    await listed(h, 'taken', newRef());
    expect(await h.run.checkName({ run, name: 'Taken' })).toMatchObject({ ok: false, reason: 'machine-name-taken' });
    expect(await h.run.install({ run, name: 'dc-vm9' })).toMatchObject({ ok: false, reason: 'prefix-names-machine' });
    expect(await h.run.install({ run, name: 'a/b' })).toMatchObject({ ok: false, reason: 'shape' });
    expect(step(h)).toBe('ready');
    expect(await h.run.checkName({ run, name: 'build-box' })).toEqual({ ok: true });

    const g = await world({ machine: { wrapper: true, running: false } });
    await listed(g, 'old-name', g.machine.ref);
    const second = await ready(g);
    expect(g.status().ready).toMatchObject({ name: 'old-name', nameLocked: true });
    expect(await g.run.install({ run: second, name: 'build-box' })).toMatchObject({ ok: false, reason: 'shape' });
  });

  it('a member who stops being an admin between the start and Enrolling is refused there, before any code is minted', async () => {
    const h = await world();
    const run = await ready(h);
    // the person this Mac signs as is no admin by now (a head that demoted them, as mayEnroll reads it)
    h.self = { member: h.members.BEA, device: 'dev-bea' };
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'start-refused', step: 'enrolling', values: { reason: 'not-admin' }, left: null } });
    expect(h.hub.mints).toEqual([]);
    expect(enrollRan(h)).toEqual([]);
  });
});

describe('A19: what the machine already is', () => {
  it('a machine enrolled with the listed key: the link recorded, done "already", nothing installed or minted', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'org-listed', name: 'build-box', org: ORG });
    await h.moveHead((s) => {
      s.machines.push({ name: 'build-box', ref: h.machine.ref, pub: h.machine.key!.pub, owners: [h.members.OWNER] });
      s.machineNames.push({ name: 'build-box', ref: h.machine.ref });
    });
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'already', name: 'build-box' } });
    expect(h.status().steps.map((s) => s.id)).toEqual(['connecting', 'checking', 'done']);
    expect(h.links.read(null)).toMatchObject([{ ref: h.machine.ref, mawsd: { stands: 'same' } }]);
    expect(h.hub.mints).toEqual([]);
  });

  it('each refusing row, and never a re-enrollment or --replace', async () => {
    const cases: Array<[string, (h: Harness) => Promise<void>, Record<string, string>]> = [
      ['certified', async (h) => void Object.assign(h.machine, { enrollment: 'org-listed', name: 'dc-vm1', org: ORG, delegated: true, key: await generateSigningKey() }), { name: 'dc-vm1' }],
      ['other-org', async (h) => void Object.assign(h.machine, { enrollment: 'org-listed', name: 'build-box', org: 'another-org', key: await generateSigningKey() }), { org: 'another-org' }],
      [
        'listed-differs',
        async (h) => {
          Object.assign(h.machine, { enrollment: 'none' });
          await listed(h, 'box-1', h.machine.ref);
        },
        { name: 'box-1' },
      ],
      ['left-enrolled', async (h) => void Object.assign(h.machine, { enrollment: 'hub-confirmed', name: 'box-2', org: ORG, key: await generateSigningKey() }), { name: 'box-2' }],
      ['listed-there', async (h) => void Object.assign(h.machine, { enrollment: 'org-listed', name: 'box-3', org: ORG, key: await generateSigningKey() }), { name: 'box-3' }],
    ];
    for (const [reason, setUp, values] of cases) {
      const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
      await setUp(h);
      await ready(h);
      expect(h.status(), reason).toMatchObject({ step: 'failed', failure: { reason, step: 'checking', values, left: null } });
      expect(h.hub.mints).toEqual([]);
      expect(h.session!.ran.some((r) => r.command.includes('--replace'))).toBe(false);
    }
  });

  it('the fifth row reads the head again first: a machine this Mac is merely behind on is found already enrolled', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'org-listed', name: 'build-box', org: ORG });
    // the hub holds a state listing it that this Mac has not adopted: the row reads the head again before it refuses
    const ref = h.machine.ref;
    const pub = h.machine.key.pub;
    await h.moveHeadOnHubOnly((s) => {
      s.machines.push({ name: 'build-box', ref, pub, owners: [h.members.OWNER] });
      s.machineNames.push({ name: 'build-box', ref });
    });
    expect(h.held.head().state.machines).toEqual([]);
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'already' } });
  });

  it('the fifth row classifies the key even with no state in the slot: an adoption that clears it mid-check finds the machine already enrolled', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'hub-confirmed', name: 'build-box', org: ORG });
    const ref = h.machine.ref;
    const pub = h.machine.key.pub;
    await h.moveHeadOnHubOnly((s) => {
      s.machines.push({ name: 'build-box', ref, pub, owners: [h.members.OWNER] });
      s.machineNames.push({ name: 'build-box', ref });
    });
    // the row's own read of the head lands before the adoption, and the slot is empty by then (the adoption cleared it)
    h.port.reread = async () => {};
    expect(h.port.signPending()).toBe(false);
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'already', name: 'build-box' } });
  });

  it('a machine whose keys say none, with a ref only a newer head lists, is refused `listed-differs` on the head read again, and nothing is minted', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
    const ref = h.machine.ref;
    const key = await generateSigningKey();
    await h.moveHeadOnHubOnly((s) => {
      s.machines.push({ name: 'box-9', ref, pub: key.pub, owners: [h.members.OWNER] });
      s.machineNames.push({ name: 'box-9', ref });
    });
    expect(h.held.head().state.machines).toEqual([]);
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'listed-differs', step: 'checking', values: { name: 'box-9' } } });
    expect(h.hub.mints).toEqual([]);
  });

  it('a signed state that lists the machine, kept after the start, is `sign-pending`; one there before the start refuses it', async () => {
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP } } });
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'hub-confirmed', name: 'build-box', org: ORG });
    const { ref, key } = h.machine;
    // ssh's question holds the run at Connecting while this Mac keeps a state listing the machine that the hub has not had
    h.questions = [{ kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false }];
    const started = await h.run.start(ADD(), WINDOW);
    await h.until(() => h.run.status()?.prompt !== null, 'the question');
    h.online = false;
    await h.signer.sign({
      summary: 'add',
      lines: [],
      apply: (d) => {
        d.machines.push({ name: 'build-box', ref, pub: key.pub, owners: [h.members.OWNER] });
        d.machineNames.push({ name: 'build-box', ref });
      },
    });
    expect(h.signer.pending()).toMatchObject({ fork: false, refused: null });
    h.run.answer({ run: started.ok ? started.run : 0, prompt: h.status().prompt!.id, answer: 'pw' });
    await h.until(() => step(h) === 'failed' || step(h) === 'ready', 'the check');
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'sign-pending', step: 'checking', values: { name: 'build-box' }, left: null } });
    await h.run.cancel({ run: started.ok ? started.run : 0 });
    h.online = true;
    expect(await h.run.start(ADD(), WINDOW)).toMatchObject({ ok: false, reason: 'sign-pending' });
  });

  it('read twice when the run installs: a mawsd that was not running answers after the install, and its listed key ends the run "already"', async () => {
    const h = await world({ machine: { wrapper: true, running: false, installed: { state: 'identified', identity: { sha: 'c'.repeat(40), order: 100 } } } });
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'org-listed', name: 'build-box', org: ORG });
    await listed(h, 'build-box', h.machine.ref, h.machine.key.pub);
    const run = await ready(h);
    expect(h.status()).toMatchObject({ step: 'ready', ready: { installs: true } });
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'already', name: 'build-box' } });
    expect(h.status().steps.map((m) => m.id)).toEqual(['connecting', 'checking', 'installing', 'done']); // the steps that ran
    expect(h.hub.mints).toEqual([]);
  });

  it('decides before any pack: a running machine with the listed key is "already", its link recorded, with no manifest asked and none needed', async () => {
    // an older build there, which an add would replace, and no pack published for this one
    const h = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: { sha: 'c'.repeat(40), order: 100 } } } });
    h.manifestFails = true;
    h.machine.key = await generateSigningKey();
    Object.assign(h.machine, { enrollment: 'org-listed', name: 'build-box', org: ORG });
    await listed(h, 'build-box', h.machine.ref, h.machine.key.pub);
    await ready(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'already', name: 'build-box' } });
    expect(h.manifests).toBe(0);
    expect(h.links.read(null)).toMatchObject([{ ref: h.machine.ref, mawsd: { sha: 'c'.repeat(40), stands: 'older' } }]);
  });

  it('keys not read never mint by themselves: still unread after the install fails `enroll`; unread with nothing to install fails at the check', async () => {
    const h = await world();
    h.installAnswer = async (m) => {
      Object.assign(m, { wrapper: true, running: false }); // installed, and its mawsd does not answer
      return { change: 'installed', release: 'r', leftover: null };
    };
    const run = await ready(h);
    expect(h.status()).toMatchObject({ step: 'ready', ready: { installs: true } });
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'enroll', step: 'enrolling', left: null } });
    expect(h.hub.mints).toEqual([]);

    const g = await world({ machine: { wrapper: true, running: true, keysUnread: true, installed: { state: 'identified', identity: APP } } });
    await ready(g);
    expect(g.status()).toMatchObject({ step: 'failed', failure: { reason: 'enroll', step: 'checking' } });
    expect(g.hub.mints).toEqual([]);
  });
});

describe('A28: the code on one stdin, and an echo of it goes nowhere', () => {
  it('the code is in the enroll channel stdin alone: no argument, log line, status or event', async () => {
    const h = await world();
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    const [enroll] = enrollRan(h);
    const code = enroll!.stdin!.trim();
    expect(code).toMatch(/^smns-enroll-v2\./);
    const stdins = h.session!.ran.filter((r) => r.stdin?.includes(code));
    expect(stdins).toHaveLength(1);
    for (const r of h.session!.ran) expect(r.command).not.toContain(code);
    for (const text of outward(h)) expect(text).not.toContain(code);
  });

  for (const [exit, how] of [
    [4, 'exit 4'],
    [1, 'a failing exit'],
  ] as const) {
    it(`a machine that echoes the code in its stdout, its stderr and its JSON's name and org, on ${how}: the code is nowhere`, async () => {
      const h = await world();
      h.machine.enroll = async (code, redeem) => {
        await redeem();
        return { code: exit, stdout: `${code}\n${JSON.stringify({ enrollment: 'hub-confirmed', name: code, org: code, ref: h.machine.ref })}\n`, stderr: `${code}\nthe hub refused the enrollment: 409 ${code}\n` };
      };
      const run = await ready(h);
      await pressed(h, run);
      await settled(h);
      const code = enrollRan(h)[0]!.stdin!.trim();
      for (const text of outward(h)) expect(text).not.toContain(code);
      for (const text of outward(h)) expect(text).not.toContain(code.slice(15, 60));
    });
  }

  it("a fragment of the code that fits the error word's grammar, reflected as the hub's answer, is not shown: only the status is", async () => {
    // a fixed code, as the endpoint's fixture makes one, holding a run that fits the error word's grammar
    const FRAGMENT = 'q7f-x0k2zz-m4p9';
    const CODE = `smns-enroll-v2.AbC9_${FRAGMENT}_ZyX8-QwE7`;
    const h = await world();
    const start = h.port.start.bind(h.port);
    h.port.start = async (input, asker) => {
      const started = await start(input, asker);
      return started.ok ? { ...started, code: CODE } : started;
    };
    h.machine.enroll = async (code) => {
      expect(code).toBe(CODE);
      return { code: 1, stderr: `the hub refused the enrollment: 409 ${FRAGMENT}\n` };
    };
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'hub-refused', technical: 'mawsd enroll exited 1 · the hub answered 409' } });
    for (const text of outward(h)) expect(text).not.toContain(FRAGMENT);
  });
});

describe('A28: an older command line that gives up at 10 s', () => {
  it("is reconciled against the machine's keys every 3 s: the enrollment shown at the third read goes on to the comparison", async () => {
    const h = await world({ machine: { os: 'Darwin', arch: 'arm64', wrapper: true, running: true } });
    let reads = 0;
    h.machine.enroll = async (_code, redeem) => {
      h.clock.now += 10_000;
      void redeem();
      return { code: 1, stderr: 'mawsd did not answer daemon.endpoint within 10 s\n' };
    };
    const own = { ...h.machine };
    h.machine.keys = () => (++reads < 3 ? { code: 0, stdout: `${JSON.stringify({ enrollment: 'none', ref: own.ref, delegated: false })}\n` } : null);
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added' } });
  });

  it('counts its 200 s from the code-bearing channel, not from the mint: a mint held 150 s does not shorten it', async () => {
    const h = await world({ machine: { os: 'Darwin', arch: 'arm64', wrapper: true, running: true } });
    h.machine.enroll = async () => ({ code: 1, stderr: 'mawsd did not answer daemon.endpoint within 10 s\n' });
    h.hub.holdMint.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.holdMint.release !== null, 'the mint');
    h.clock.now += 150_000;
    const t0 = h.clock.now;
    h.hub.holdMint.release!();
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'enroll', step: 'enrolling' } });
    expect(h.clock.now - t0).toBeGreaterThanOrEqual(RECONCILE_MS - 3_000);
  });

  it('one that never shows the enrollment fails `enroll` at 200 s of the run clock', async () => {
    const h = await world({ machine: { os: 'Darwin', arch: 'arm64', wrapper: true, running: true } });
    h.machine.enroll = async () => ({ code: 1, stderr: 'mawsd did not answer daemon.endpoint within 10 s\n' });
    const run = await ready(h);
    const t0 = h.clock.now;
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'enroll', step: 'enrolling', left: 'unknown' } });
    expect(h.clock.now - t0).toBeGreaterThanOrEqual(RECONCILE_MS - 3_000);
    expect(h.clock.now - t0).toBeLessThan(RECONCILE_MS + 3_000);
    expect(h.enrollment.status()).toBeNull(); // its own generation cancelled
  });
});

describe('§12: the enroll step’s own failures, with A34’s words for what is known', () => {
  it('each recognised refusal is its reason, details composed from fields, and nothing said of a signature', async () => {
    for (const [stderr, reason, technical] of [
      ['enroll failed: fetch failed', 'hub-unreachable', 'mawsd enroll exited 1 · the hub was not reached'],
      ['the hub refused the enrollment: 409 name-taken', 'hub-name-taken', 'mawsd enroll exited 1 · the hub answered 409 name-taken'],
      ['the hub refused the enrollment: 410 expired', 'hub-refused', 'mawsd enroll exited 1 · the hub answered 410 expired'],
      ['enroll failed: the socket hung up', 'enroll', 'mawsd enroll exited 1'],
    ] as const) {
      const h = await world();
      h.machine.enroll = async () => ({ code: 1, stderr: `${stderr}\n` });
      const run = await ready(h);
      await pressed(h, run);
      await settled(h);
      expect(h.status(), reason).toMatchObject({ step: 'failed', failure: { reason, step: 'enrolling', technical, left: 'unknown', ...(reason === 'hub-unreachable' ? { values: { hub: HUB } } : {}) } });
      expect(h.run.status()!.steps).toEqual([
        { id: 'connecting', state: 'done' },
        { id: 'checking', state: 'done' },
        { id: 'installing', state: 'done' },
        { id: 'enrolling', state: 'failed' },
        { id: 'approving', state: 'waiting' },
        { id: 'done', state: 'waiting' },
      ]);
      expect(h.enrollment.status()).toBeNull();
    }
  });

  it('no key within 60 s of the answer fails `no-key`, and its generation is cancelled', async () => {
    const h = await world();
    h.machine.enroll = async () => ({ code: 4, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name: 'build-box', org: ORG, ref: h.machine.ref })}\n` });
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'no-key', step: 'enrolling', technical: 'the hub showed no key within 60 s' } });
    expect(CANDIDATE_MS).toBe(60_000);
    expect(h.enrollment.status()).toBeNull();
  });
});

describe('A29 and A34: the keys compared, and a run that stops after the code', () => {
  it('a mismatch never calls the signer, cancels the generation by its number, runs no unenroll, and says nothing was signed', async () => {
    const h = await world();
    const other = await keyId((await generateSigningKey()).pub);
    h.machine.keys = () => ({ code: 0, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name: 'build-box', org: ORG, ref: h.machine.ref, delegated: false, keyId: other })}\n` });
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'keys-mismatch', step: 'enrolling', left: 'unsigned', values: { name: 'build-box' } } });
    expect(h.dialogs).toBe(0);
    expect(h.touchIds).toEqual([]);
    expect(h.enrollment.status()).toBeNull();
    expect(h.session!.ran.some((r) => r.command.includes('unenroll'))).toBe(false);
    for (const text of outward(h)) expect(text).not.toMatch(/unenroll/);
  });

  // the comparison needs a key from the machine: with none read, the keys did not differ, the hub's was never matched
  for (const [how, answer] of [
    ['timed out', () => ({ failure: new SshTimeout(30_000) })],
    ['answered with no object', () => ({ code: 1, stderr: 'mawsd: the daemon did not answer\n' })],
    ['named no key', (h: Harness) => ({ code: 0, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name: 'build-box', org: ORG, ref: h.machine.ref, delegated: false })}\n` })],
  ] as const) {
    it(`keys --json that ${how} ends \`no-key\`, never \`keys-mismatch\`, and nothing is signed`, async () => {
      const h = await world();
      h.machine.keys = () => answer(h);
      const run = await ready(h);
      await pressed(h, run);
      await settled(h);
      expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'no-key', step: 'enrolling', left: 'unsigned', technical: "the machine's keys --json named no key" } });
      expect(h.dialogs).toBe(0);
      expect(h.enrollment.status()).toBeNull();
    });
  }

  it('a Cancel at the confirmation keeps the step at Approve; neither prompt again until ssh.add.approve, which asks each once more', async () => {
    const h = await world();
    h.dialogAnswer = 1; // Cancel
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'approving', approval: 'cancelled' });
    expect([h.dialogs, h.touchIds.length]).toEqual([1, 0]);
    h.dialogAnswer = 0;
    h.run.approve({ run });
    await h.until(() => step(h) === 'done', 'the approval');
    expect([h.dialogs, h.touchIds.length]).toEqual([2, 1]);
    expect(h.status().outcome).toMatchObject({ kind: 'added' });
  });

  it('a Cancel after a cancelled Touch ID ends `stopped`, unsigned: the signer answered kept: false', async () => {
    const h = await world();
    h.touchAnswer = { ok: false, reason: 'cancelled' };
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'approving', approval: 'cancelled' });
    await h.run.cancel({ run });
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'stopped', step: 'approving', left: 'unsigned' } });
    expect(h.enrollment.status()).toBeNull();
  });

  it('an approval whose post went unanswered, the state still in the slot, ends done (pending), waiting on the signer to post it again', async () => {
    const h = await world();
    h.hub.postAnswer = { answer: { ok: false, kind: 'unreachable', detail: 'fetch failed' }, keep: false };
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'pending', name: 'build-box', waits: 'retrying' } });
    expect(h.signer.pending()).not.toBeNull();
  });

  it('an approval that failed after the hub kept its state: the head read again lists the key, and the run ends done (added)', async () => {
    const h = await world();
    // the hub keeps the state and answers 503: the signer answers a failure, and the run's read of the head adopts it
    h.hub.postAnswer = { answer: { ok: false, kind: 'status', status: 503, error: 'hub-updating' }, keep: true };
    const answers: unknown[] = [];
    const approve = h.port.approve.bind(h.port);
    h.port.approve = async (input) => {
      const answer = await approve(input);
      answers.push(answer);
      return answer;
    };
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(answers).toEqual([expect.objectContaining({ ok: false, reason: 'hub' })]);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added', name: 'build-box', version: h.held.head().state.version } });
    expect(h.links.read(null)).toHaveLength(1);
  });

  // Decision Log 42: a refusal leaves the state pending; only the signer's own fork verdict is `signed-fork`
  for (const [answer, waits, refused] of [
    [{ ok: false, kind: 'status', status: 503, error: 'hub-updating' }, 'refused', '503 hub-updating'],
    [{ ok: false, kind: 'status', status: 429, error: 'rate-limited' }, 'refused', '429 rate-limited'],
    [{ ok: false, kind: 'status', status: 409, error: 'bad-signature' }, 'refused', '409 bad-signature'],
    [{ ok: false, kind: 'denied', status: 403 }, 'blocked', 'denied (403)'],
  ] as const) {
    it(`a post answered ${refused} leaves the state pending, waiting ${waits}`, async () => {
      const h = await world();
      h.hub.postAnswer = { answer, keep: false };
      const run = await ready(h);
      await pressed(h, run);
      await settled(h);
      expect(h.signer.pending()).toMatchObject({ refused, fork: false });
      expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'pending', name: 'build-box', waits } });
      expect(h.enrollment.status()).not.toBeNull(); // signed: its generation is not cancelled
    });
  }

  it('an approval that throws proves nothing: `unsure`, never "nothing was signed"', async () => {
    const h = await world();
    h.port.approve = async () => {
      throw new Error('the signer failed');
    };
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'sign-refused', step: 'approving', left: 'unsure', values: { reason: 'invalid' } } });
  });

  it('evidence from SSH alone never declares an add: a mismatch stays a failure, and a redemption with no candidate says nothing was signed, whatever the head lists', async () => {
    const listedAnyway = async () => ({ kind: 'listed', version: 9 }) as const;
    // a mismatch, the port claiming the candidate listed
    const h = await world();
    h.port.classify = listedAnyway;
    h.machine.keys = () => ({ code: 0, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name: 'build-box', org: ORG, ref: h.machine.ref, delegated: false, keyId: 'A'.repeat(22) })}\n` });
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'keys-mismatch', left: 'unsigned' } });
    expect(h.links.read(null)).toEqual([]);
    // the machine's keys show an enrollment, the hub never a candidate
    const g = await world();
    g.port.classify = listedAnyway;
    g.machine.enroll = async () => ({ code: 1, stderr: 'mawsd did not answer daemon.endpoint within 10 s\n' });
    g.machine.keys = () => ({ code: 0, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name: 'build-box', org: ORG, ref: g.machine.ref, delegated: false, keyId: 'B'.repeat(22) })}\n` });
    const second = await ready(g);
    await pressed(g, second);
    await settled(g);
    expect(g.status()).toMatchObject({ step: 'failed', failure: { reason: 'no-key', left: 'unsigned' } });
    expect(g.links.read(null)).toEqual([]);
  });

  it('a slot judged a fork ends failed, left `signed-fork`', async () => {
    const h = await world();
    // another state takes the version while the person is asked: the post is refused not-head, the slot a fork
    h.hub.hold.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.hold.release !== null, 'the post');
    await h.moveHeadOnHubOnly();
    h.hub.hold.release!();
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'sign-refused', step: 'approving', left: 'signed-fork' } });
  });

  it('a refusal without kept, and the candidate found neither on the head nor in the slot: `unsure`, never "nothing was signed"', async () => {
    const h = await world();
    h.hub.postAnswer = { answer: { ok: false, kind: 'status', status: 503, error: 'hub-updating' }, keep: false };
    // the slot settled away (another Mac's discard, say) by the time the run classifies: the port finds neither
    h.port.classify = async () => ({ kind: 'none' });
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'sign-refused', step: 'approving', left: 'unsure', values: { reason: 'hub' } } });
    expect(h.enrollment.status()).toBeNull();
  });

  it('a Cancel while the approval post is outstanding waits for its answer, then classifies', async () => {
    const h = await world();
    h.hub.hold.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.hold.release !== null, 'the post');
    const cancelled = h.run.cancel({ run });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(step(h)).toBe('approving');
    h.hub.hold.release!();
    await cancelled;
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added' } });
  });

  it('a Cancel during the sync after the approval leaves one completion: one sync, one Done, a success never overwritten', async () => {
    const h = await world();
    h.hub.hold.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.hold.release !== null, 'the post');
    // the sync after the approval is held until the Cancel is in
    const session = h.session!;
    const runCommand = session.run.bind(session);
    let releaseSync!: () => void;
    const syncHeld = new Promise<void>((resolve) => (releaseSync = resolve));
    session.run = async (command, options) => {
      if ('program' in command && command.args.includes('sync')) await syncHeld;
      return runCommand(command, options);
    };
    h.hub.hold.release!();
    await h.until(() => session.ran.length > 0 && h.signer.pending() === null && h.held.head().state.machines.length === 1, 'the approval');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancelled = h.run.cancel({ run });
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseSync();
    await cancelled;
    await settled(h);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added', synced: true } });
    expect(h.statuses.filter((s) => s?.step === 'done')).toHaveLength(1);
    expect(session.ran.filter((r) => r.command.includes("'sync'"))).toHaveLength(1);
  });

  it('a Cancel right after the code was written, before anything shows the machine redeemed it, ends `unknown`', async () => {
    const h = await world();
    let release!: () => void;
    h.machine.enroll = () => new Promise((resolve) => (release = () => resolve({ code: 4, stdout: '' })));
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => enrollRan(h).length === 1, 'the code written');
    await h.run.cancel({ run });
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'stopped', step: 'enrolling', left: 'unknown' } });
    release();
    expect(h.enrollment.status()).toBeNull();
  });

  it('a dropped connection during Approve does not fail the run; Done then says the machine connects at its next read', async () => {
    const h = await world();
    h.hub.hold.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.hold.release !== null, 'the post');
    (h.session as unknown as { drop(): void }).drop();
    const session = h.session!;
    session.run = async () => {
      throw { reason: 'connection-lost', technical: 'master gone' };
    };
    h.hub.hold.release!();
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'added', synced: false } });
  });
});

describe('the run ends with its enrollment, and with the sign-in (§11, A36)', () => {
  it('a disconnect while the code is minted: the run fails, the mint is cancelled when it resolves, and a later start is not refused busy', async () => {
    const h = await world();
    h.hub.holdMint.armed = true;
    const run = await ready(h);
    await pressed(h, run);
    await h.until(() => h.hub.holdMint.release !== null, 'the mint');
    (h.session as unknown as { drop(): void }).drop();
    await h.until(() => step(h) === 'failed', 'the failure');
    expect(h.status()).toMatchObject({ failure: { reason: 'connection-lost', step: 'enrolling', left: null } });
    h.hub.holdMint.release!();
    await h.until(() => h.hub.enrollments.length === 1, 'the mint resolved');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.enrollment.status()).toBeNull();
    expect(enrollRan(h)).toEqual([]);
    expect(await h.enrollment.start({ name: 'gpu-box' }, OTHER_WINDOW, 'sheet')).toMatchObject({ ok: true });
  });

  it('the sign-in ending drops a run before the code, ends Installing `install-stopped`, and classifies a run after the code', async () => {
    const a = await world();
    await ready(a);
    a.signOut();
    await a.until(() => a.run.status() === null, 'the drop');
    expect(a.opens[0]!.closed).toBe(true);

    const b = await world();
    const rb = await ready(b);
    b.installHangs = true;
    await pressed(b, rb);
    await b.until(() => b.installs === 1, 'the install');
    b.signOut();
    expect(b.status()).toMatchObject({ step: 'failed', failure: { reason: 'install-stopped', step: 'installing' } });

    const c = await world();
    c.dialogAnswer = 1;
    const rc = await ready(c);
    await pressed(c, rc);
    await settled(c);
    expect(c.status()).toMatchObject({ step: 'approving', approval: 'cancelled' });
    c.signOut();
    await c.until(() => step(c) === 'failed', 'the stop');
    expect(c.status()).toMatchObject({ failure: { reason: 'stopped', step: 'approving', left: 'unsigned' } });
  });
});

describe('A36: the two paths do not touch each other’s enrollment', () => {
  it("a sheet's enrollment with its code and candidate: an SSH start is refused busy, and the sheet's generation, candidate and approval stand", async () => {
    const h = await world();
    const sheet = await h.enrollment.start({ name: 'gpu-box' }, OTHER_WINDOW, 'sheet');
    if (!sheet.ok) throw new Error('sheet refused');
    expect(await h.run.start(ADD(), WINDOW)).toMatchObject({ ok: false, reason: 'busy' });
    expect(h.opens).toEqual([]);
    await h.redeemElsewhere(sheet.code, 'gpu-box');
    await h.until(() => h.enrollment.status()?.candidate != null, "the sheet's candidate");
    const shown = h.enrollment.status()!;
    expect(await h.run.start(ADD(), WINDOW)).toMatchObject({ ok: false, reason: 'busy' });
    expect(h.opens).toEqual([]);
    expect(h.enrollment.status()).toEqual(shown);
    expect(shown).toMatchObject({ generation: sheet.generation, owner: 'sheet' });
    expect(await h.enrollment.approve({ generation: shown.generation, digest: shown.candidate!.digest }, 'sheet')).toMatchObject({ ok: true });
  });

  it('an SSH run whose start loses the race at Enrolling fails and leaves the sheet’s enrollment as it was', async () => {
    const h = await world();
    const run = await ready(h);
    const sheet = await h.enrollment.start({ name: 'gpu-box' }, OTHER_WINDOW, 'sheet');
    if (!sheet.ok) throw new Error('sheet refused');
    const before = h.enrollment.status();
    await pressed(h, run);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'start-refused', values: { reason: 'busy' }, left: null } });
    expect(h.enrollment.status()).toEqual(before);
    expect(enrollRan(h)).toEqual([]);
    await h.redeemElsewhere(sheet.code, 'gpu-box');
    await h.until(() => h.enrollment.status()?.candidate != null, "the sheet's candidate");
    const shown = h.enrollment.status()!;
    expect(await h.enrollment.approve({ generation: shown.generation, digest: shown.candidate!.digest }, 'sheet')).toMatchObject({ ok: true });
  });

  it("an SSH run's enrollment: org.enroll.approve and org.enroll.cancel reach nothing of it, and its own approval waits for the match", async () => {
    const h = await world();
    h.dialogAnswer = 1;
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    const shown = h.enrollment.status()!;
    expect(shown.owner).toBe('ssh');
    expect(await h.enrollment.approve({ generation: shown.generation, digest: shown.candidate!.digest }, 'sheet')).toMatchObject({ ok: false, kept: false });
    expect(h.enrollment.cancelRun({ generation: shown.generation }, WINDOW, 'sheet')).toMatchObject({ ok: false });
    expect(h.dialogs).toBe(1);
    expect(h.enrollment.status()).toEqual(shown);
  });
});

describe('updates (§10)', () => {
  async function linked(h: Harness, mawsd: { sha: string; order: number | null } | null) {
    Object.assign(h.machine, { wrapper: true, running: true, installed: mawsd === null ? { state: 'unknown' } : { state: 'identified', identity: mawsd } });
    await listed(h, 'build-box', h.machine.ref);
    h.links.record({ ref: h.machine.ref, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: null });
  }
  const update = (h: Harness) => h.run.start({ machine: h.machine.ref, purpose: 'update' }, WINDOW);

  it('an older mawsd is replaced: Connecting, Checking, Installing, Done, and nothing asked of the org', async () => {
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    h.self = { member: h.members.BEA, device: 'dev-bea' }; // an update asks nothing of the org
    const started = await update(h);
    expect(started.ok).toBe(true);
    await settled(h);
    expect(h.status()).toMatchObject({ purpose: 'update', target: { machine: h.machine.ref }, step: 'done', outcome: { kind: 'updated' } });
    expect(h.status().steps.map((s) => s.id)).toEqual(['connecting', 'checking', 'installing', 'done']);
    expect(h.links.read(null)[0]!.mawsd).toEqual({ sha: APP.sha, stands: 'same', against: APP.sha });
    expect(h.hub.mints).toEqual([]);
  });

  it('the same commit ends "up to date"; newer, unorderable and unreadable are refused, recorded with the app commit and the build seen, and install nothing', async () => {
    for (const [mawsd, end, stands, build] of [
      [APP, 'current', 'same', undefined],
      [{ sha: 'd'.repeat(40), order: 300 }, 'newer', 'newer', undefined],
      [{ sha: 'd'.repeat(40), order: null }, 'incomparable', 'incomparable', undefined],
      [null, 'unknown-release', 'unknown', 'eeeeeeee'], // the commit read over SSH, before the handshake's
    ] as const) {
      const h = await world();
      await linked(h, mawsd);
      h.machine.runningCommit = mawsd === null ? 'eeeeeeee' : undefined;
      if (mawsd === null) h.observed.set(h.machine.ref, '0.1.0+fffffff'); // a handshake that may be stale
      await update(h);
      await settled(h);
      if (end === 'current') expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'current' } });
      else expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: end, step: 'checking' } });
      expect(h.installs).toBe(0);
      expect(h.links.read(null)[0]!.mawsd).toEqual({ sha: mawsd === null ? null : mawsd.sha, stands, against: APP.sha, ...(build === undefined ? {} : { build }) });
    }
  });

  it("is up to date only when the daemon runs this build: a release current under an older daemon (an interrupted flip) is installed again, and the run ends updated", async () => {
    const h = await world();
    await linked(h, APP);
    h.machine.runningCommit = 'cccccccc'; // the daemon a flip left running, before its restart
    let asked = 0;
    h.installAnswer = async (m) => {
      asked++;
      Object.assign(m, { runningCommit: undefined });
      return { change: 'same', release: MANIFEST.packs['linux-x64'].release, leftover: null };
    };
    await update(h);
    await settled(h);
    expect(asked).toBe(1);
    expect(h.status()).toMatchObject({ step: 'done', outcome: { kind: 'updated' } });
    // an add meets the same machine the same way: what runs, not what is current, is what it enrolls with
    const g = await world({ machine: { wrapper: true, running: true, installed: { state: 'identified', identity: APP }, runningCommit: 'cccccccc' } });
    await ready(g);
    expect(g.status()).toMatchObject({ step: 'ready', ready: { installs: true } });
  });

  it('an unreadable release hides Update mawsd for the build seen running, under this app commit, and for no other build (Acceptance 12)', async () => {
    const h = await world();
    await linked(h, null);
    h.machine.runningCommit = 'eeeeeeee';
    h.observed.set(h.machine.ref, '0.1.0+eeeeeee');
    await update(h);
    await settled(h);
    const [link] = h.links.read(null);
    const up = (build: string) => ({ state: 'up', build });
    const app = { sha: APP.sha, commit: APP.sha.slice(0, 7) };
    expect(updateOffered({ link: link!, machine: up('0.1.0+eeeeeee'), certified: false, app })).toBe(false);
    expect(updateOffered({ link: link!, machine: up('0.1.0+fffffff'), certified: false, app })).toBe(true);
    expect(updateOffered({ link: link!, machine: up('0.1.0+eeeeeee'), certified: false, app: { sha: 'b'.repeat(40), commit: 'bbbbbbb' } })).toBe(true);
  });

  it('an update dropped during Checking, after its check found the linked machine, refreshes the link', async () => {
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    let release!: () => void;
    h.packs.manifest = () => new Promise((resolve) => (release = () => resolve(MANIFEST)));
    const started = await update(h);
    await h.until(() => release !== undefined, 'the manifest');
    await h.run.cancel({ run: started.ok ? started.run : 0 });
    expect(h.run.status()).toBeNull();
    expect(h.links.read(null)[0]!.mawsd).toEqual({ sha: 'c'.repeat(40), stands: 'older', against: APP.sha });
    release();
  });

  it("the lock's refusal of a newer build records that build, read again; one that does not read hides nothing", async () => {
    const newer = { sha: 'd'.repeat(40), order: 300 };
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    h.installAnswer = async (m) => {
      m.installed = { state: 'identified', identity: newer }; // another Mac installed it meanwhile
      throw { reason: 'newer', values: {}, technical: 'newer there' };
    };
    await update(h);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'newer', step: 'installing' } });
    expect(h.links.read(null)[0]!.mawsd).toEqual({ sha: newer.sha, stands: 'newer', against: APP.sha });

    const g = await world();
    await linked(g, { sha: 'c'.repeat(40), order: 100 });
    g.installAnswer = async (m) => {
      m.installed = { state: 'unknown' };
      throw { reason: 'newer', values: {}, technical: 'newer there' };
    };
    await update(g);
    await settled(g);
    expect(g.links.read(null)[0]!.mawsd).toEqual({ sha: 'c'.repeat(40), stands: 'older', against: APP.sha }); // the check's
  });

  it('the lock refusing newer A while the handshake still names older B hides the mark for A alone; B back shows it', async () => {
    const A = { sha: 'a1'.repeat(20), order: 300 };
    const B = { sha: 'b2'.repeat(20), order: 100 };
    const h = await world();
    await linked(h, B);
    h.observed.set(h.machine.ref, `0.1.0+${B.sha.slice(0, 7)}`); // the RL2 handshake, stale
    h.installAnswer = async (m) => {
      m.installed = { state: 'identified', identity: A };
      throw { reason: 'newer', values: {}, technical: 'newer there' };
    };
    await update(h);
    await settled(h);
    const [link] = h.links.read(null);
    expect(link!.mawsd).toEqual({ sha: A.sha, stands: 'newer', against: APP.sha });
    const app = { sha: APP.sha, commit: APP.sha.slice(0, 7) };
    expect(updateOffered({ link: link!, machine: { state: 'up', build: `0.1.0+${A.sha.slice(0, 7)}` }, certified: false, app })).toBe(false);
    expect(updateOffered({ link: link!, machine: { state: 'up', build: `0.1.0+${B.sha.slice(0, 7)}` }, certified: false, app })).toBe(true);
  });

  it("a lock-time `unknown-release` after an identified older check records `unknown` against the commit running, which hides the mark for that build", async () => {
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    h.installAnswer = async (m) => {
      Object.assign(m, { installed: { state: 'unknown' }, runningCommit: '9a9a9a9a' }); // its release unreadable, its commit read
      throw { reason: 'unknown-release', values: {}, technical: 'no readable release there' };
    };
    await update(h);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'unknown-release', step: 'installing' } });
    const [link] = h.links.read(null);
    expect(link!.mawsd).toEqual({ sha: null, stands: 'unknown', against: APP.sha, build: '9a9a9a9a' });
    const app = { sha: APP.sha, commit: APP.sha.slice(0, 7) };
    expect(updateOffered({ link: link!, machine: { state: 'up', build: '0.1.0+9a9a9a9' }, certified: false, app })).toBe(false);
    expect(updateOffered({ link: link!, machine: { state: 'up', build: '0.1.0+c0c0c0c' }, certified: false, app })).toBe(true);
    // a `newer` whose release is not re-established keeps the check's identity, which hides nothing
    const g = await world();
    await linked(g, { sha: 'c'.repeat(40), order: 100 });
    g.installAnswer = async (m) => {
      Object.assign(m, { installed: { state: 'unknown' }, runningCommit: '9a9a9a9a' });
      throw { reason: 'newer', values: {}, technical: 'newer there' };
    };
    await update(g);
    await settled(g);
    expect(g.links.read(null)[0]!.mawsd).toEqual({ sha: 'c'.repeat(40), stands: 'older', against: APP.sha });
  });

  it('a failed or stopped update refreshes the link with what its check established', async () => {
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    h.installAnswer = async () => {
      throw { reason: 'copy', values: {}, technical: 'the copy failed' };
    };
    await update(h);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'copy' } });
    expect(h.links.read(null)[0]!.mawsd).toEqual({ sha: 'c'.repeat(40), stands: 'older', against: APP.sha });

    const g = await world();
    await linked(g, { sha: 'c'.repeat(40), order: 100 });
    g.installHangs = true;
    const started = await update(g);
    await g.until(() => g.installs === 1, 'the install');
    await g.run.cancel({ run: started.ok ? started.run : 0 });
    expect(g.status()).toMatchObject({ step: 'failed', failure: { reason: 'install-stopped' } });
    expect(g.links.read(null)[0]!.mawsd).toEqual({ sha: 'c'.repeat(40), stands: 'older', against: APP.sha });
  });

  it('admission drops no link against a head an adoption replaced while it was read', async () => {
    const h = await world();
    const stale = await h.port.head(); // read before the machine was listed
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    expect(stale!.held()).toBe(false);
    const head = h.port.head.bind(h.port);
    h.port.head = async () => {
      h.port.head = head;
      return stale;
    };
    expect(await update(h)).toMatchObject({ ok: false, reason: 'no-link' });
    expect(h.links.read(null).map((l) => l.ref)).toEqual([h.machine.ref]);
    expect(await update(h)).toMatchObject({ ok: true });
  });

  it('an address that now leads to another machine fails `other-machine`; a ref with no link is `no-link`', async () => {
    const h = await world();
    await linked(h, { sha: 'c'.repeat(40), order: 100 });
    const ref = h.machine.ref;
    h.machine.ref = newRef();
    const started = await h.run.start({ machine: ref, purpose: 'update' }, WINDOW);
    expect(started.ok).toBe(true);
    await settled(h);
    expect(h.status()).toMatchObject({ step: 'failed', failure: { reason: 'other-machine', values: { name: 'build-box' } } });
    expect(await h.run.start({ machine: newRef(), purpose: 'update' }, WINDOW)).toMatchObject({ ok: false, reason: 'no-link' });
  });
});

describe('the links (A32)', () => {
  it('a link is dropped at the next read once the org no longer lists its ref', async () => {
    const h = await world();
    const run = await ready(h);
    await pressed(h, run);
    await settled(h);
    expect(h.links.read(null)).toHaveLength(1);
    const entry = h.held.head().state.machines.find((m) => m.ref === h.machine.ref)!;
    const kid = await keyId(entry.pub);
    await h.moveHead((s) => {
      s.machines = s.machines.filter((m) => m.ref !== entry.ref);
      s.retired.push({ keyId: kid, pub: entry.pub, notAfter: s.issued, holder: { machine: entry.ref } });
    });
    const head = await h.port.head();
    expect(h.links.read((ref) => head!.lists(ref) !== null)).toEqual([]);
    expect(JSON.parse(readFileSync(h.linksFile, 'utf8')).machines).toEqual([]);
  });
});

describe('A22: the name prefilled', () => {
  it('an alias with characters outside the grammar, a typed host, an IP, and the reserved names', () => {
    expect(prefillName({ kind: 'alias', alias: 'build+box' })).toBe('build-box');
    expect(prefillName({ kind: 'alias', alias: '_.gpu-1' })).toBe('gpu-1');
    expect(prefillName({ kind: 'alias', alias: 'x'.repeat(80) })).toHaveLength(63);
    expect(prefillName({ kind: 'typed', user: 'dev', host: 'build-box.example.com', port: 2222 })).toBe('build-box');
    expect(prefillName({ kind: 'typed', user: null, host: '192.0.2.7', port: null })).toBe('');
    expect(prefillName({ kind: 'typed', user: null, host: '2001:db8::1', port: null })).toBe('');
    expect(prefillName({ kind: 'alias', alias: 'HUB' })).toBe('');
    expect(prefillName({ kind: 'alias', alias: 'legacy' })).toBe('');
  });
});

