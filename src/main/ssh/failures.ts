// Why a connection failed (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, §12's
// connection rows; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// A table over ssh's stderr, tried in order, the first that fits ruling. A question the person cancelled comes first:
// ssh then prints only what the refusal did to it. A changed key comes before a strict refusal, since ssh ends its
// changed-key warning with the strict refusal's own words. Anything not recognised is `connection-lost`.
//
// The technical text is the last lines ssh printed, less the notes of a key it added, until a password, passphrase or
// challenge has been answered on the connection (`answered`). From then on a server's text can carry that answer back (a
// banner, a disconnect message), so the text is only the words the row matched, never the line around them, or how
// ssh exited when no row matched (A15).
import type { SshFailure, SshFailureReason, SshPrompt } from './types';

const TECHNICAL_LINES = 12;

// Each row's pattern, and for a pattern with a wildcard the fixed words that stand for its match.
const TABLE: Array<{ pattern: RegExp; reason: SshFailureReason; words?: string }> = [
  {
    pattern: /REMOTE HOST IDENTIFICATION HAS CHANGED|^Host key for .* has changed and you have requested strict checking/m,
    reason: 'host-key-changed',
    words: 'REMOTE HOST IDENTIFICATION HAS CHANGED',
  },
  {
    pattern: /^No \S+ host key is known for .* and you have requested strict checking/m,
    reason: 'host-key-strict',
    words: 'No host key is known and you have requested strict checking',
  },
  { pattern: /Could not resolve hostname/, reason: 'no-such-host' },
  { pattern: /Connection refused/, reason: 'refused-port' },
  { pattern: /timed out|No route to host|Network is unreachable|Host is down/, reason: 'unreachable' },
  { pattern: /Permission denied|Too many authentication failures/, reason: 'auth' },
];

export function classifySshFailure(stderr: string, cancelled: SshPrompt['kind'] | null, answered: { code: number | null } | null = null): SshFailure {
  const exit = answered === null ? '' : answered.code === null ? 'ssh was ended by a signal' : `ssh exited ${answered.code}`;
  const lines = stderr
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('Warning: Permanently added '))
    .slice(-TECHNICAL_LINES)
    .join('\n');
  if (cancelled === 'host-key') return { reason: 'host-key-refused', technical: answered ? exit : lines };
  if (cancelled !== null && cancelled !== 'notice') return { reason: 'cancelled', technical: answered ? exit : lines };
  for (const row of TABLE) {
    const match = row.pattern.exec(stderr);
    if (match) return { reason: row.reason, technical: answered ? (row.words ?? match[0]) : lines };
  }
  return { reason: 'connection-lost', technical: answered ? exit : lines };
}
