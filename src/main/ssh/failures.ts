// Why a connection failed (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, §12's
// connection rows; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// A table over ssh's stderr, tried in order, the first that fits ruling. A question the person cancelled comes first:
// ssh then prints only what the refusal did to it. A changed key comes before a strict refusal, since ssh ends its
// changed-key warning with the strict refusal's own words. Anything not recognised is `connection-lost`. The technical
// text is the last lines ssh printed, less the notes of a key it added.
import type { SshFailure, SshFailureReason, SshPrompt } from './types';

const TECHNICAL_LINES = 12;

const TABLE: Array<[RegExp, SshFailureReason]> = [
  [/HOST IDENTIFICATION HAS CHANGED|^Host key for .* has changed and you have requested strict checking/m, 'host-key-changed'],
  [/^No \S+ host key is known for .* and you have requested strict checking/m, 'host-key-strict'],
  [/Could not resolve hostname/, 'no-such-host'],
  [/Connection refused/, 'refused-port'],
  [/timed out|No route to host|Network is unreachable|Host is down/, 'unreachable'],
  [/Permission denied|Too many authentication failures/, 'auth'],
];

export function classifySshFailure(stderr: string, cancelled: SshPrompt['kind'] | null): SshFailure {
  const technical = stderr
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('Warning: Permanently added '))
    .slice(-TECHNICAL_LINES)
    .join('\n');
  if (cancelled === 'host-key') return { reason: 'host-key-refused', technical };
  if (cancelled !== null && cancelled !== 'notice') return { reason: 'cancelled', technical };
  const row = TABLE.find(([pattern]) => pattern.test(stderr));
  return { reason: row?.[1] ?? 'connection-lost', technical };
}
