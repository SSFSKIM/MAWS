// The picker's hosts: the `Host` aliases of ~/.ssh/config (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// A parser of MAWS's own that executes nothing: `ssh -G` would run every `Match exec` command it meets, once per row,
// each time the picker opened. So the file system is the only dependency, and there is no spawner to call. It reads:
// - the aliases, in file order, following `Include` (relative paths under ~/.ssh, `~` and globs expanded, sorted as
//   glob(3) sorts, to ssh's own depth of 16); a pattern with `*` or `?`, or one starting with `!`, names no alias, nor
//   does a `Match` block; each alias once;
// - a row's detail: the `HostName`, `User` and `Port` written literally in a block that names the alias, the first
//   value as ssh takes the first, and nothing where that value is a `%` token. The detail is a hint, and decides nothing.
// known_hosts is not read, and nothing is written. Only a regular file is opened: the listing runs on main, where a FIFO
// an Include glob picks up would block the whole app at its open (it is told as a file that could not be read).
import { join } from 'node:path';

export type ConfigFs = { readFileSync(path: string, encoding: 'utf8'): string; readdirSync(path: string): string[]; statSync(path: string): { isFile(): boolean } };
export type ConfigHost = { alias: string; literal: { user: string | null; hostname: string | null; port: number | null } };

const MAX_DEPTH = 16; // ssh's READCONF_MAX_DEPTH

type Written = { user?: string; hostname?: string; port?: string };

export function listConfigHosts(deps: { fs: ConfigFs; home: string }): { hosts: ConfigHost[]; problem: string | null } {
  const { fs, home } = deps;
  const sshDir = join(home, '.ssh');
  const order: string[] = [];
  const written = new Map<string, Written>();
  let problem: string | null = null;
  const shown = (path: string) => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

  function readFile(path: string, depth: number): void {
    let text: string;
    try {
      if (!fs.statSync(path).isFile()) {
        problem ??= `${shown(path)}: not a regular file`;
        return;
      }
      text = fs.readFileSync(path, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') problem ??= `${shown(path)}: ${code ?? String(error)}`;
      return;
    }
    let block: string[] = []; // the aliases the current block names; none under Match or a pattern-only Host
    for (const line of text.split(/\r?\n/)) {
      const parsed = parseLine(line);
      if (parsed === null) continue;
      const [keyword, args] = parsed;
      if (keyword === 'host') {
        block = args.filter((pattern) => !/[*?]/.test(pattern) && !pattern.startsWith('!'));
        for (const alias of block) {
          if (written.has(alias)) continue;
          written.set(alias, {});
          order.push(alias);
        }
      } else if (keyword === 'match') {
        block = [];
      } else if (keyword === 'include') {
        if (depth + 1 > MAX_DEPTH) {
          problem ??= `${shown(path)}: too many nested Include lines`;
          continue;
        }
        for (const arg of args) {
          const expanded = arg.startsWith('~/') ? join(home, arg.slice(2)) : arg.startsWith('/') ? arg : join(sshDir, arg);
          const files = expandGlob(expanded, fs);
          if (files === null) problem ??= `${shown(path)}: Include ${arg} is not a pattern ssh can read`;
          for (const file of files ?? []) readFile(file, depth + 1);
        }
      } else if ((keyword === 'user' || keyword === 'hostname' || keyword === 'port') && args[0] !== undefined) {
        for (const alias of block) {
          const values = written.get(alias)!;
          values[keyword] ??= args[0];
        }
      }
    }
  }

  readFile(join(sshDir, 'config'), 0);
  const hosts = order.map((alias) => {
    const values = written.get(alias)!;
    const port = literal(values.port);
    return {
      alias,
      literal: {
        user: literal(values.user),
        hostname: literal(values.hostname),
        port: port !== null && /^[0-9]{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535 ? Number(port) : null,
      },
    };
  });
  return { hosts, problem };
}

function literal(value: string | undefined): string | null {
  return value === undefined || value.includes('%') || value === '' ? null : value;
}

// One line as ssh splits it: a keyword, case-insensitive, then its arguments after whitespace or one `=`, double or
// single quotes grouping, and an unquoted `#` starting a comment.
function parseLine(line: string): [string, string[]] | null {
  const match = /^\s*([A-Za-z]+)\s*(?:=\s*|\s+|$)(.*)$/.exec(line);
  if (!match || line.trimStart().startsWith('#')) return null;
  const args: string[] = [];
  const rest = match[2]!;
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i]!)) i++;
    if (i >= rest.length || rest[i] === '#') break;
    let arg = '';
    if (rest[i] === '"' || rest[i] === "'") {
      const end = rest.indexOf(rest[i]!, i + 1);
      arg = end < 0 ? rest.slice(i + 1) : rest.slice(i + 1, end);
      i = end < 0 ? rest.length : end + 1;
    } else {
      while (i < rest.length && !/\s/.test(rest[i]!)) arg += rest[i++];
    }
    args.push(arg);
  }
  return [match[1]!.toLowerCase(), args];
}

// glob(3) over the path's components: `*`, `?` and `[…]` within one component, a leading dot matched only by a leading
// dot, the matches sorted. A path with no wildcard is itself, whether or not it exists (its read decides). A pattern that
// is not a glob (`[z-a]`) answers null: that one is skipped, and the rest of the file is read.
function expandGlob(path: string, fs: ConfigFs): string[] | null {
  if (!/[*?[]/.test(path)) return [path];
  let found = ['/'];
  for (const part of path.split('/').filter(Boolean)) {
    if (!/[*?[]/.test(part)) {
      found = found.map((dir) => join(dir, part));
      continue;
    }
    let pattern: RegExp;
    try {
      pattern = globPart(part);
    } catch {
      return null;
    }
    const next: string[] = [];
    for (const dir of found) {
      let names: string[];
      try {
        names = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names.sort()) {
        if (name.startsWith('.') && !part.startsWith('.')) continue;
        if (pattern.test(name)) next.push(join(dir, name));
      }
    }
    found = next;
  }
  return found;
}

function globPart(part: string): RegExp {
  let source = '';
  for (let i = 0; i < part.length; i++) {
    const char = part[i]!;
    if (char === '*') source += '.*';
    else if (char === '?') source += '.';
    else if (char === '[') {
      const end = part.indexOf(']', i + 2);
      if (end < 0) source += '\\[';
      else {
        const body = part.slice(i + 1, end).replace(/\\/g, '\\\\');
        source += body.startsWith('!') ? `[^${body.slice(1)}]` : `[${body}]`;
        i = end;
      }
    } else source += char.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}
