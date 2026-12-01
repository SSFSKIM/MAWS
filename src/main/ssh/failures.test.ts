// Why a connection failed, from what ssh printed (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, §12's connection rows; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7). The stderr texts are OpenSSH_10.5p1's, recorded against loopback sshds with scratch keys
// (the made-up names stand where the run named the scratch directory and the account).
import { describe, expect, it } from 'vitest';
import { classifySshFailure } from './failures';

const CHANGED = `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!
Someone could be eavesdropping on you right now (man-in-the-middle attack)!
It is also possible that a host key has just been changed.
The fingerprint for the ED25519 key sent by the remote host is
SHA256:Za1Cznopc0evUBUTwevCKikN41pR+mEAptxbYLgJg+E.
Please contact your system administrator.
Add correct host key in /scratch/known_hosts to get rid of this message.
Offending ED25519 key in /scratch/known_hosts:1
Host key for [127.0.0.1]:42611 has changed and you have requested strict checking.
Host key verification failed.
`;

describe('classifySshFailure (§12)', () => {
  it.each([
    ['ssh: Could not resolve hostname no-such-host.invalid: nodename nor servname provided, or not known\n', 'no-such-host'],
    ['ssh: connect to host 192.0.2.10 port 22: Operation timed out\n', 'unreachable'],
    ['ssh: connect to host 192.0.2.10 port 22: Connection timed out\n', 'unreachable'],
    ['Connection timed out during banner exchange\nConnection to UNKNOWN port 65535 timed out\n', 'unreachable'],
    ['ssh: connect to host 192.0.2.10 port 22: No route to host\n', 'unreachable'],
    ['ssh: connect to host 192.0.2.10 port 22: Network is unreachable\n', 'unreachable'],
    ['ssh: connect to host 192.0.2.10 port 22: Host is down\n', 'unreachable'],
    ['ssh: connect to host 127.0.0.1 port 42699: Connection refused\n', 'refused-port'],
    ['dev@127.0.0.1: Permission denied (publickey).\n', 'auth'],
    ['Received disconnect from 192.0.2.10 port 22:2: Too many authentication failures\n', 'auth'],
    [CHANGED, 'host-key-changed'],
    ['No ED25519 host key is known for [127.0.0.1]:42611 and you have requested strict checking.\nHost key verification failed.\n', 'host-key-strict'],
    ['Connection closed by UNKNOWN port 65535\n', 'connection-lost'],
    ['Host key verification failed.\n', 'connection-lost'],
    ['', 'connection-lost'],
  ])('reads %j as %s', (stderr, reason) => {
    expect(classifySshFailure(stderr, null).reason).toBe(reason);
  });

  it('takes a question the person cancelled over what ssh then printed', () => {
    expect(classifySshFailure('Host key verification failed.\n', 'host-key')).toEqual({ reason: 'host-key-refused', technical: 'Host key verification failed.' });
    expect(classifySshFailure('dev@127.0.0.1: Permission denied (publickey).\n', 'passphrase').reason).toBe('cancelled');
    expect(classifySshFailure('', 'password').reason).toBe('cancelled');
    expect(classifySshFailure('', 'challenge').reason).toBe('cancelled');
  });

  it('keeps the last lines ssh printed as the technical text, warnings of an added key left out', () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    const failure = classifySshFailure(`Warning: Permanently added '[127.0.0.1]:42611' (ED25519) to the list of known hosts.\n${long}\n`, null);
    expect(failure.technical.split('\n')).toEqual(Array.from({ length: 12 }, (_, i) => `line ${i + 18}`));
  });

  it('once an answer was given, says only the words it matched, or how ssh exited, and no other text ssh printed', () => {
    const banner = 'Received disconnect from 192.0.2.10 port 22:2: sentinel-answer Too many authentication failures\n';
    expect(classifySshFailure(banner, null, { code: 255 })).toEqual({ reason: 'auth', technical: 'Too many authentication failures' });
    expect(classifySshFailure(`sentinel-answer\n${CHANGED}`, null, { code: 255 })).toEqual({ reason: 'host-key-changed', technical: 'REMOTE HOST IDENTIFICATION HAS CHANGED' });
    expect(classifySshFailure('Host key for sentinel-answer has changed and you have requested strict checking.\n', null, { code: 255 })).toEqual({
      reason: 'host-key-changed',
      technical: 'REMOTE HOST IDENTIFICATION HAS CHANGED',
    });
    expect(classifySshFailure('No ED25519 host key is known for sentinel-answer and you have requested strict checking.\n', null, { code: 255 })).toEqual({
      reason: 'host-key-strict',
      technical: 'No host key is known and you have requested strict checking',
    });
    expect(classifySshFailure('sentinel-answer\n', null, { code: 255 })).toEqual({ reason: 'connection-lost', technical: 'ssh exited 255' });
    expect(classifySshFailure('sentinel-answer\n', null, { code: null })).toEqual({ reason: 'connection-lost', technical: 'ssh was ended by a signal' });
    expect(classifySshFailure('sentinel-answer\n', 'password', { code: 255 })).toEqual({ reason: 'cancelled', technical: 'ssh exited 255' });
  });
});
