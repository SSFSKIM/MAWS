// A connector's sign-in, begun from another machine and done here (RW10 G11, P3): Claude Code's own `mcp login
// --no-browser`, which keeps what it is given where it keeps all its sign-ins. It says an address to open and listens for
// the browser on this machine's own loopback. The person's browser is elsewhere, so the address goes to it, and what it
// came back with is brought to that listener from here (src/main/machines/sign-in.ts has the other end).
//
// - Claude Code gives the address only on a terminal, so it runs under `script`. That one starts it in a session of its
//   own, so to end it is to press ^C there, and what is left of it all after a grace is ended by number. macOS's `script`
//   takes no socket for its keyboard, which is what Node gives for a pipe, so a shell puts a real one between.
// - The address and what comes back hold what a sign-in is made with: they are in no log, no file and no command line.
import { execFile, spawn } from 'node:child_process';
import { get } from 'node:http';
import type { End } from '@shared/customized/act';
import { answerTo, pageOf, type Visit } from '@shared/customized/act-connectors';

export const LOGIN_MS = { page: 60_000 /* to give an address */, person: 5 * 60_000, after: 30_000 /* to end once the browser came back */, grace: 3_000 } as const;
const SAID_MAX = 64 * 1024;

export interface Login {
  /** Where it waits for its person; null: not yet, or it is past that. */
  visit(): Visit | null;
  /** Brings what the browser came back with; false: it isn't what is waited for, or nobody took it. */
  came(url: string): Promise<boolean>;
  readonly end: Promise<End>;
  stop(): void;
}
const word = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;
/** The shell's line: `script` with the program under it and its record going nowhere, and then its status, which `cat` would keep from being heard. */
const underTerminal = (platform: NodeJS.Platform, line: readonly string[]): string => {
  const command = line.map(word).join(' ');
  return `cat | { script ${platform === 'darwin' ? `-q /dev/null ${command}` : `-qec ${word(command)} /dev/null`} 2>/dev/null; printf '\\001%s\\001' "$?"; }`;
};
// eslint-disable-next-line no-control-regex -- it is what no program prints by itself
const STATUS = /\x01(\d+)\x01$/;

/** The address in what was printed: whole in the link a terminal is given, else as it stands in the text. */
export function addressIn(said: string): ReturnType<typeof pageOf> {
  // eslint-disable-next-line no-control-regex -- a terminal's link begins and ends with them
  for (const [, url] of said.matchAll(/\x1b\]8;[^;\x07\x1b]*;(https?:\/\/[^\x07\x1b]+)(?:\x07|\x1b\\)/g)) { const page = pageOf(url!); if (page !== null) return page; }
  // eslint-disable-next-line no-control-regex -- as above
  for (const [url] of said.replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, ' ').matchAll(/https?:\/\/[^\s\x07\x1b]+(?=[\s\x07\x1b])/g)) { const page = pageOf(url); if (page !== null) return page; }
  return null;
}

/** The programs `pid` started, and those they did, as the system lists them. */
const below = (pid: number): Promise<number[]> => new Promise((resolve) => execFile('ps', ['-A', '-o', 'pid=,ppid='], (_, out) => {
  const all = (out ?? '').split('\n').map((line) => line.trim().split(/\s+/).map(Number));
  const of = (parent: number): number[] => all.filter(([, each]) => each === parent).flatMap(([id]) => [id!, ...of(id!)]);
  resolve(of(pid));
}));
const kill = (pid: number): void => { try { process.kill(pid, 'SIGKILL'); } catch { /* it is gone */ } };

export function login({ name, binary, cwd, env, platform = process.platform, ms = LOGIN_MS }:
{ name: string; binary: string; cwd: string; env: Record<string, string>; platform?: NodeJS.Platform; ms?: Readonly<Record<keyof typeof LOGIN_MS, number>> }): Login {
  let visit: Visit | null = null;
  let shown = false; // the address was given
  let denied = false;
  let ended: 'stopped' | 'time' | 'no-state' | null = null;
  let said = '';
  let timer: NodeJS.Timeout | undefined;
  let status: number | null = null; // the program's own, once it ended
  const child = spawn('/bin/sh', ['-c', underTerminal(platform, [binary, 'mcp', 'login', name, '--no-browser'])], { cwd, env: { ...env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  const over = (why: NonNullable<typeof ended>) => {
    if (ended !== null) return;
    ended = why;
    visit = null;
    clearTimeout(timer);
    child.stdin.write('\x03');
    timer = setTimeout(() => void (async () => {
      if (child.pid !== undefined) for (const pid of [...(await below(child.pid)), child.pid]) kill(pid);
    })(), ms.grace);
  };
  const within = (limit: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => over('time'), limit);
  };
  within(ms.page);
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    said = `${said}${text}`.slice(-SAID_MAX);
    status = Number(STATUS.exec(said)?.[1] ?? NaN);
    if (!Number.isNaN(status)) return void child.stdin.end();
    const found = shown || ended !== null ? null : addressIn(said);
    if (found === null) return;
    if (!found.named) return over('no-state');
    [visit, shown, said] = [{ url: found.url, back: found.back }, true, ''];
    within(ms.person);
  });
  const end = new Promise<End>((resolve) => {
    const tell = () => {
      clearTimeout(timer);
      visit = null;
      resolve(ended === 'stopped' ? { is: 'stopped' }
        : ended === null && status === 0 ? { is: 'done' }
          : { is: 'refused', why: ended === 'time' || ended === 'no-state' ? ended : denied ? 'denied' : shown ? 'claude' : /unknown (?:command|option)/i.test(said) ? 'old-claude' : 'no-page' });
    };
    child.once('error', tell).once('close', tell);
  });
  return {
    visit: () => visit,
    end,
    stop: () => over('stopped'),
    async came(url) {
      const waits = visit;
      const answer = waits === null ? null : answerTo(waits, url);
      if (answer === null) return false;
      denied = answer === 'denied';
      const took = await new Promise<boolean>((resolve) => {
        const request = get(url, { timeout: 10_000 }, (answer) => { answer.resume(); resolve(true); });
        request.once('timeout', () => request.destroy());
        request.once('error', () => resolve(false));
      });
      if (!took || ended !== null) return false;
      visit = null;
      within(ms.after);
      return true;
    },
  };
}
