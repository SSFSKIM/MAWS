// A typed target and the destination ssh dials (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A7 and A8; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// A typed target is `[user@]host[:port]`, an IPv6 host in brackets; anything else is refused, so nothing a person types
// starts with `-` or carries a shell or ssh metacharacter. An alias is dialled as itself (A8), so the connection is the
// one `ssh build-box` makes in a terminal; every list puts `--` before the destination all the same (args.ts).
import { isIP } from 'node:net';
import type { SshTarget } from './types';

const USER = '[A-Za-z0-9_][A-Za-z0-9_.-]*';
const NAME = '[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\\.?'; // a final dot: the DNS root
const IPV6 = '[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*';
const TYPED = new RegExp(`^(?:(${USER})@)?(?:\\[(${IPV6})\\]|(${NAME}))(?::([0-9]{1,5}))?$`);

export function parseTypedTarget(text: string): { user: string | null; host: string; port: number | null } | null {
  const match = TYPED.exec(text.trim());
  if (!match) return null;
  const port = match[4] === undefined ? null : Number(match[4]);
  if (port !== null && (port < 1 || port > 65535)) return null;
  if (match[2] !== undefined && isIP(match[2]) !== 6) return null;
  return { user: match[1] ?? null, host: match[2] ?? match[3]!, port };
}

/** What follows `--` on every command line: the alias itself, or the typed `user@host` (its port goes in `-p`). */
export function destinationOf(target: SshTarget): string {
  if (target.kind === 'alias') return target.alias;
  return target.user === null ? target.host : `${target.user}@${target.host}`;
}
