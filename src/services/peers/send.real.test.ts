// The wake's send against a real sminos (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, §13 (d); M4's
// "against a real sminos on a scratch home", the cases that need no engine; acceptance 17's second half): the sender
// MAWS's spine runs (./send.ts) over the sminos installed on this Mac, or the one PEERS_REAL_SMINOS names (its
// `bin/sminos`), at 1.84.0 or newer, with a scratch HOME and SMINOS_HOME and a git repository as the project, as
// sminos's own rig makes them (doperpowers sminos/tests/test_threads.py, `Machine`). Another machine's session is
// written into the project's log through sminos's own module, as sminos's test of the guard does
// (test_send_session.py, `test_a_seatless_thread_gone_from_here_never_reaches_another_machines_session_of_its_id`).
// The cases that need a session to run (a long turn kept, a seat filled again) are test/live/peers-wake.live.test.ts.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPeersSender, type PeersSender } from './send';
import { atLeast, PEERS_SEND_FLOOR } from './version';

/** The real sminos to run, or why there is none here. */
function realSminos(): { command: string; scripts: string } | { why: string } {
  // macOS: the Mac lane's machines have sminos installed for their user; the Linux runners have none
  if (process.platform !== 'darwin') return { why: 'not macOS, where the Mac lane keeps a real sminos' };
  let command = process.env.PEERS_REAL_SMINOS;
  if (command === undefined) {
    try {
      const registry = JSON.parse(readFileSync(join(homedir(), '.claude', 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { installPath?: string }[]> };
      const installed = registry.plugins?.['sminos@doperpowers']?.[0]?.installPath;
      if (installed !== undefined) command = join(installed, 'bin', 'sminos');
    } catch {
      // no registry: none installed
    }
  }
  if (command === undefined || !existsSync(command)) return { why: 'no sminos is installed for this user, and PEERS_REAL_SMINOS names none' };
  const plugin = dirname(dirname(command));
  let version: string | null;
  try {
    version = (JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: string }).version ?? null;
  } catch {
    version = null;
  }
  if (version === null || !atLeast(version, PEERS_SEND_FLOOR)) return { why: `the sminos found is ${version ?? 'of no readable version'}, below ${PEERS_SEND_FLOOR}` };
  if (spawnSync('python3', ['--version']).status !== 0) return { why: 'no python3 to run sminos' };
  return { command, scripts: join(plugin, 'skills', 'sminos', 'scripts') };
}

const found = realSminos();
const reason = 'why' in found ? found.why : '';

let root: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-peers-real-'));
  env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(root, 'h'), SMINOS_HOME: join(root, 's') };
  mkdirSync(join(root, 'h', '.claude', 'sessions'), { recursive: true });
  mkdirSync(join(root, 's'), { recursive: true });
  spawnSync('git', ['init', '-q', join(root, 'work')]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** sminos's own module, run in the scratch home: `code` sees `sminos`, `root` (the project's repository) and `args`. */
function inSminos(code: string, ...args: string[]): string {
  if (!('scripts' in found)) throw new Error(reason);
  const prelude = `import json, os, sys\nsys.path.insert(0, ${JSON.stringify(found.scripts)})\nimport sminos\nroot = ${JSON.stringify(join(root, 'work'))}\nargs = sys.argv[1:]\nsminos.forget_caches()\np = sminos.resolve_project(root)\nsminos.project_path(p, "log")\n`;
  const ran = spawnSync('python3', ['-I', '-c', `${prelude}${code}`, ...args], { env, encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(`sminos's module: ${ran.stderr}`);
  return ran.stdout.trim();
}
const messages = () => Number(inSminos('print(sum(1 for q in sminos.known_projects() for e in sminos.log_read(q) if e["kind"] in ("say", "human")))'));

function sender(): PeersSender {
  if (!('command' in found)) throw new Error(reason);
  return createPeersSender({
    home: Promise.resolve(env.SMINOS_HOME!),
    shell: Promise.resolve(env),
    env: { MAWS_SMINOS_CLI: found.command },
    configHome: Promise.resolve(join(root, 'h', '.claude')),
    locate: { underTest: true },
  });
}

describe.skipIf(reason !== '')(`the guarded send against a real sminos${reason === '' ? '' : ` (skipped: ${reason})`}`, () => {
  it('records nothing for a seatless thread gone from here while another machine holds a session of its id, and says so in sminos’s words', async () => {
    const gone = randomUUID();
    const listed = inSminos(
      `gone = args[0]\nwriter = "far/" + gone\npath = sminos.writer_path(p, writer)\nos.makedirs(os.path.dirname(path), exist_ok=True)\nopen(path, "w").write(json.dumps({"ts": sminos.now(ms=True), "writer": writer, "seq": 1, "kind": "joined", "session": gone, "alias": "twin", "name_source": "user", "machine": "far", "cwd": "/w", "worktree": "", "role": "", "seat": "", "by": "", "session_kind": "interactive"}) + "\\n")\nsminos.forget_caches()\nprint(any(m.session == gone and not m.local for m in sminos.view_of(p).members))`,
      gone,
    );
    expect(listed).toBe('True'); // the other machine's session of that id is a member known here
    const before = messages();
    const sent = await sender().send(gone, 'for the session that is gone');
    expect(sent).toMatchObject({ outcome: 'refused', id: null, words: expect.stringMatching(/^no send: .*not a session of this machine; nothing was recorded$/) });
    expect(messages()).toBe(before);
  });

  it('passes a message that opens with a dash as the message, never as a flag', async () => {
    const sent = await sender().send(randomUUID(), '--wait for me');
    expect(sent).toMatchObject({ outcome: 'refused', words: expect.stringMatching(/^no send: /) }); // a usage error would be exit 2
  });
});
