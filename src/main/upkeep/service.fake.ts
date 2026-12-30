// A machine for the tests of ./service.ts and ./run.ts, in a scratch home: the scripts are the product's own and run with this
// machine's /bin/sh; its system's programs (systemctl or launchctl, flock, ps) are stand-ins that read and move one
// folder of state, /proc is a folder of it too, and its mawsd is a wrapper that answers or doesn't. Test-only.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SshSession } from '../ssh';
import { localSession } from '../ssh-add/session.fake';

export const REF = 'MiniMachineRef00000000';
export const KEY = 'key-of-the-mini';
export const OLD = '0.25.0-0123456789ab-content';
export const OLD_SHA = `0123456789ab${'0'.repeat(28)}`;
const hex = (n: number): string => n.toString(16).padStart(32, '0');

export function fakeService({ os = 'Linux', home: name = 'home dir' }: { os?: 'Linux' | 'Darwin'; home?: string } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-upkeep-')));
  const [home, bin, state] = [join(root, name), join(root, 'bin'), join(root, 'state')];
  for (const dir of [home, bin, state]) mkdirSync(dir);
  const profile = os === 'Linux' ? join(home, '.config', 'MAWS') : join(home, 'Library', 'Application Support', 'MAWS');
  const mawsd = join(home, '.local', 'share', 'maws', 'mawsd');
  const set = (file: string, value: string | number) => writeFileSync(join(state, file), String(value));
  const exe = (at: string, target: string) => {
    rmSync(join(state, at), { force: true });
    symlinkSync(target, join(state, at));
  };
  mkdirSync(join(state, 'proc'));
  exe('exe', '/usr/bin/false');
  set('environ', `MAWS_USER_DATA=${profile}\0`);
  const get = (file: string) => readFileSync(join(state, file), 'utf8');
  const stub = (file: string, body: string) => {
    writeFileSync(join(bin, file), `#!/bin/sh\nS='${state}'\n${body}\n`);
    chmodSync(join(bin, file), 0o755);
  };
  stub('uname', `case "$1" in -s) echo ${os} ;; -m) echo x86_64 ;; esac`);
  stub('getconf', 'case "$1" in GNU_LIBC_VERSION) echo "glibc 2.31" ;; LONG_BIT) echo 64 ;; *) exit 1 ;; esac');
  stub('loginctl', 'cat >/dev/null; echo yes');
  stub('systemd-analyze', 'cat >/dev/null');
  // the lock is a real one, on the script's own descriptor. `taken`: another holds it; `meanwhile`: what happens while it is waited for
  const lock = (perl: string) => `[ ! -e "$S/taken" ] || exit 1
[ ! -e "$S/meanwhile" ] || { mv "$S/meanwhile" "$S/then"; . "$S/then"; }
exec /usr/bin/perl ${perl}`;
  stub('flock', lock(`-MFcntl=:flock -e 'open(my $f, ">>&=", 9) or exit 1; exit(flock($f, LOCK_EX) ? 0 : 1)'`));
  stub('perl', lock('"$@"'));
  stub('ps', '[ ! -e "$S/no-ps" ] || exit 1; echo "Wed Dec 30 16:51:$(cat "$S/pid") 2026"');
  const next = `n=$(($(cat "$S/pid") + 1)); [ "$n" -gt 1 ] || n=$(cat "$S/next"); echo $((n + 1)) >"$S/next"; echo "$n" >"$S/pid"; printf '%032x' "$n" >"$S/invocation"; echo active >"$S/active"; echo running >"$S/sub"; mkdir "$S/proc/$n"; cp -P "$S/exe" "$S/proc/$n/exe"; cp "$S/environ" "$S/proc/$n/environ"; rm -f "$S/hangs"`;
  stub('systemctl', `cat >/dev/null
[ ! -e "$S/no-manager" ] || exit 1
case "$*" in
  "--user show-environment") ;;
  "--user show mawsd.service -p LoadState --value") cat "$S/load" ;;
  "--user show mawsd.service -p Environment --value") cat "$S/environment" ;;
  "--user show mawsd.service -p MainPID --value") cat "$S/pid" ;;
  "--user show mawsd.service -p InvocationID --value") cat "$S/invocation" ;;
  "--user show mawsd.service -p ActiveState --value") cat "$S/active" ;;
  "--user show mawsd.service -p SubState --value") cat "$S/sub" ;;
  "--user show mawsd.service -p NeedDaemonReload --value") cat "$S/reload" ;;
  "--user show mawsd.service -p "*) ;;
  *) echo "$*" >>"$S/did"; case "$2" in start|restart) [ ! -e "$S/refuses" ] || { echo "Job for mawsd.service failed" >&2; exit 1; }; ${next} ;; esac ;;
esac`);
  stub('launchctl', `case "$1" in
  print) [ "$(cat "$S/load")" = loaded ] || exit 113
    echo "$2 = {"; echo "	state = running"; echo "	environment = {"; echo "		MAWS_USER_DATA => $(cat "$S/environment")"; echo "	}"
    [ "$(cat "$S/pid")" = 0 ] || echo "	pid = $(cat "$S/pid")"
    echo "	last exit code = $(cat "$S/exit")"; echo "}" ;;
  *) echo "$*" >>"$S/did"; ${next} ;;
esac`);
  for (const [file, value] of Object.entries({ load: 'loaded', pid: 0, next: 41, invocation: '', active: 'inactive', sub: 'dead', reload: 'no', exit: 0, did: '' })) set(file, value);
  set('environment', os === 'Linux' ? (profile.includes(' ') ? `"MAWS_USER_DATA=${profile}"` : `MAWS_USER_DATA=${profile}`) : profile);

  mkdirSync(join(profile, 'mawsd', 'endpoint'), { recursive: true });
  mkdirSync(join(profile, 'mawsd', 'bin'));
  writeFileSync(join(profile, 'machine.json'), JSON.stringify({ version: 1, ref: REF, mintedAt: '2026-12-01T00:00:00.000Z' }, null, 2));
  const key = (id: string) => writeFileSync(join(profile, 'mawsd', 'endpoint', 'machine-key.json'), JSON.stringify({ v: 1, keyId: id, jwk: { kty: 'EC', d: 'THE-SECRET' } }));
  key(KEY);
  writeFileSync(join(profile, 'mawsd', 'bin', 'mawsd'), `#!/bin/sh\nS='${state}'\necho "$*" >>"$S/asked"\n[ ! -e "$S/hangs" ] || { cat "$S/says" >&2; exit "$(cat "$S/hangs")"; }\necho '{}'\n`, { mode: 0o755 });
  if (os === 'Darwin') {
    mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(join(home, 'Library', 'LaunchAgents', 'dev.maws.mawsd.plist'), '');
  }

  function release(name: string, sha: string, order: number | null): void {
    const dir = join(mawsd, 'releases', name);
    mkdirSync(join(dir, 'runtime', 'bin'), { recursive: true });
    symlinkSync(process.execPath, join(dir, 'runtime', 'bin', 'node'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'maws-mawsd', mawsd: { release: name, sha, order } }));
  }
  const makeCurrent = (name: string) => {
    rmSync(join(mawsd, 'current'), { force: true });
    symlinkSync(join('releases', name), join(mawsd, 'current'));
  };
  if (os === 'Linux') {
    release(OLD, OLD_SHA, 100);
    makeCurrent(OLD);
  }

  return {
    root, home, bin, profile, mawsd, set, get, stub, key, release, makeCurrent,
    session(at = home): SshSession {
      const real = localSession({ HOME: at, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
      return { ...real, run: (command, options) => real.run('script' in command ? { script: command.script.replaceAll('/proc/', `${state}/proc/`) } : command, options) };
    },
    /** Its service runs `name`; `hangs`: its mawsd's own command ends with this exit, and says `says`. */
    runs(pid = 41, name: string | null = OLD, hangs: number | null = null, says = 'mawsd is not running (no answer to the hello within 5 s)'): void {
      set('pid', pid);
      set('invocation', hex(pid));
      set('active', 'active');
      set('sub', 'running');
      if (name !== null) exe('exe', join(mawsd, 'releases', name, 'runtime', 'bin', 'node'));
      mkdirSync(join(state, 'proc', String(pid)), { recursive: true });
      exe(`proc/${pid}/exe`, readlinkSync(join(state, 'exe')));
      set(`proc/${pid}/environ`, get('environ'));
      set('says', `${says}\n`);
      if (hangs !== null) set('hangs', hangs);
    },
    stops: () => (set('pid', 0), set('active', 'inactive'), set('sub', 'dead')),
    process: (pid: number) => (os === 'Linux' ? hex(pid) : `${pid}@Wed_Dec_30_16_51_${pid}_2026`),
    /** Every line that would change something, as the service manager got it. */
    did: () => get('did').split('\n').filter(Boolean),
    asked: () => (existsSync(join(state, 'asked')) ? get('asked').split('\n').filter(Boolean) : []),
    clean: () => rmSync(root, { recursive: true, force: true }),
  };
}
export type FakeService = ReturnType<typeof fakeService>;
