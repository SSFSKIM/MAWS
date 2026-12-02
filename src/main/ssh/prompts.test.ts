// The kinds and origins of ssh's questions (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A13; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). Texts of
// two OpenSSH generations:
// - OpenSSH_10.5p1 (macOS's /usr/bin/ssh, 2026-12-01), recorded through an askpass helper against loopback sshds with
//   scratch host keys; the fingerprints are those scratch keys'.
// - OpenSSH 8.5 to 10.0, and 8.2 and 7.4 before them, composed from the format strings of sshconnect.c at the tags
//   V_9_0_P1 (the first-contact message, `xextendf(&msg1, "\n", "%s key fingerprint is %s.", …)`), V_8_2_P1 and V_7_4_P1
//   (`"The authenticity of host '%.200s (%s)' can't be established%s\n%s key fingerprint is %s.%s%s\n%s"`, ending
//   "(yes/no/[fingerprint])? " and "(yes/no)? "), with made-up hosts and fingerprints.
// - OpenSSH_9.6p1 (Ubuntu 24.04's /usr/bin/ssh, 2026-12-01), recorded by M4's live test on a VM through an askpass helper
//   against loopback sshds (test/live/support/ssh-add-vm-driver.ts); only the user, the key's directory and the
//   fingerprint are changed. Its first contact has the older "is %s." form, and ends its "other names" line with a period.
// The challenge envelope "(user@host) " is sshconnect2.c's since V_8_5_P1; the password and passphrase forms are the same
// in every generation read.
import { describe, expect, it } from 'vitest';
import { classifyPrompt } from './prompts';

const LOOPBACK = { destination: { names: ['127.0.0.1'], port: 42611 }, keepsHostKeys: true };
const BUILD_BOX = { destination: { names: ['192.0.2.10'], port: 22 }, keepsHostKeys: true };
const GPU_1 = { destination: { names: ['gpu-1.example.com'], port: 22 }, keepsHostKeys: true };

const FIRST_CONTACT_10_5 = [
  "The authenticity of host '[127.0.0.1]:42611 ([127.0.0.1]:42611)' can't be established.",
  'ED25519 key fingerprint is: SHA256:Za1Cznopc0evUBUTwevCKikN41pR+mEAptxbYLgJg+E',
  'This key is not known by any other names.',
  'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
].join('\n');
const FIRST_CONTACT_10_5_THROUGH_JUMP = {
  jump: [
    "The authenticity of host '[127.0.0.1]:42612 ([127.0.0.1]:42612)' can't be established.",
    'ED25519 key fingerprint is: SHA256:J0ND03+k3y00h8Re+qhZfCydBhltqjg+NjMat9PP5uc',
    'This key is not known by any other names.',
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
  ].join('\n'),
  destination: [
    "The authenticity of host '[127.0.0.1]:42611 (<no hostip for proxy command>)' can't be established.",
    'ED25519 key fingerprint is: SHA256:Za1Cznopc0evUBUTwevCKikN41pR+mEAptxbYLgJg+E',
    'This key is not known by any other names.',
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
  ].join('\n'),
};
const FIRST_CONTACT_9_0 = [
  "The authenticity of host 'gpu-1.example.com (192.0.2.11)' can't be established.",
  'ECDSA key fingerprint is SHA256:q3vC6PZBv0yX1mXqJt1g7l9t3cYbQe2rS0nN5yW8aKo.',
  'This key is not known by any other names',
  'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
].join('\n');
const FIRST_CONTACT_8_2 = [
  "The authenticity of host 'gpu-1.example.com (192.0.2.11)' can't be established.",
  'ECDSA key fingerprint is SHA256:q3vC6PZBv0yX1mXqJt1g7l9t3cYbQe2rS0nN5yW8aKo.',
  'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
].join('\n');
const FIRST_CONTACT_7_4 = [
  "The authenticity of host 'gpu-1.example.com (192.0.2.11)' can't be established.",
  'ECDSA key fingerprint is SHA256:q3vC6PZBv0yX1mXqJt1g7l9t3cYbQe2rS0nN5yW8aKo.',
  'Are you sure you want to continue connecting (yes/no)? ',
].join('\n');
const FIRST_CONTACT_9_6 = [
  "The authenticity of host '[127.0.0.1]:42611 ([127.0.0.1]:42611)' can't be established.",
  'ED25519 key fingerprint is SHA256:Fh3kWq0Zr7Lm2Xc9Vb4Ns8Ty1Pd6Ga5Je0Ru3Ko7Mi.',
  'This key is not known by any other names.',
  'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
].join('\n');
const FIRST_CONTACT_9_6_PORT_22 = FIRST_CONTACT_9_6.replace("'[127.0.0.1]:42611 ([127.0.0.1]:42611)'", "'127.0.0.1 (127.0.0.1)'");
const PASSPHRASE = "Enter passphrase for key '/Users/dev/.ssh/id_ed25519': ";

const ask = (text: string, hint: string | null = null, again = false) => ({ text, hint, again });

describe('classifyPrompt (A13)', () => {
  it('reads a first contact of 10.5 with its key, fingerprint and host, and whether the host’s key is kept', () => {
    expect(classifyPrompt(ask(FIRST_CONTACT_10_5), LOOPBACK)).toEqual({
      kind: 'host-key',
      origin: { kind: 'host', host: '[127.0.0.1]:42611', destination: true },
      keyType: 'ED25519',
      fingerprint: 'SHA256:Za1Cznopc0evUBUTwevCKikN41pR+mEAptxbYLgJg+E',
      kept: true,
      text: FIRST_CONTACT_10_5,
    });
    expect(classifyPrompt(ask(FIRST_CONTACT_10_5), { ...LOOPBACK, keepsHostKeys: false })).toMatchObject({ kind: 'host-key', kept: false });
  });

  it('names each host of a jump chain as its own origin, and keeps no promise about a jump’s key', () => {
    expect(classifyPrompt(ask(FIRST_CONTACT_10_5_THROUGH_JUMP.jump), LOOPBACK)).toMatchObject({
      kind: 'host-key',
      origin: { kind: 'host', host: '[127.0.0.1]:42612', destination: false },
      fingerprint: 'SHA256:J0ND03+k3y00h8Re+qhZfCydBhltqjg+NjMat9PP5uc',
      kept: null,
    });
    expect(classifyPrompt(ask(FIRST_CONTACT_10_5_THROUGH_JUMP.destination), LOOPBACK)).toMatchObject({
      kind: 'host-key',
      origin: { kind: 'host', host: '[127.0.0.1]:42611', destination: true },
      kept: true,
    });
  });

  it.each([
    ['9.0', FIRST_CONTACT_9_0],
    ['8.2', FIRST_CONTACT_8_2],
    ['7.4', FIRST_CONTACT_7_4],
  ])('reads the older generation’s first contact (%s): no colon after “is”, a trailing period', (_version, text) => {
    expect(classifyPrompt(ask(text), GPU_1)).toEqual({
      kind: 'host-key',
      origin: { kind: 'host', host: 'gpu-1.example.com', destination: true },
      keyType: 'ECDSA',
      fingerprint: 'SHA256:q3vC6PZBv0yX1mXqJt1g7l9t3cYbQe2rS0nN5yW8aKo',
      kept: true,
      text,
    });
  });

  it('reads 9.6’s texts as a Linux host’s client printed them: a first contact on a port and on 22, a passphrase, a password, a challenge', () => {
    expect(classifyPrompt(ask(FIRST_CONTACT_9_6), LOOPBACK)).toEqual({
      kind: 'host-key',
      origin: { kind: 'host', host: '[127.0.0.1]:42611', destination: true },
      keyType: 'ED25519',
      fingerprint: 'SHA256:Fh3kWq0Zr7Lm2Xc9Vb4Ns8Ty1Pd6Ga5Je0Ru3Ko7Mi',
      kept: true,
      text: FIRST_CONTACT_9_6,
    });
    const port22 = { destination: { names: ['127.0.0.1'], port: 22 }, keepsHostKeys: true };
    expect(classifyPrompt(ask(FIRST_CONTACT_9_6_PORT_22), port22)).toMatchObject({ kind: 'host-key', origin: { kind: 'host', host: '127.0.0.1', destination: true } });
    expect(classifyPrompt(ask("Enter passphrase for key '/home/dev/.maws-live-Xq1Rz9/locked': "), port22)).toEqual({ kind: 'passphrase', origin: { kind: 'this-mac' }, key: '/home/dev/.maws-live-Xq1Rz9/locked', again: false });
    expect(classifyPrompt(ask("dev@127.0.0.1's password: "), LOOPBACK)).toEqual({ kind: 'password', origin: { kind: 'host', host: '127.0.0.1', destination: true }, again: false });
    expect(classifyPrompt(ask('(dev@127.0.0.1) Password: '), LOOPBACK)).toEqual({ kind: 'challenge', origin: { kind: 'host', host: '127.0.0.1', destination: true }, text: 'Password: ', again: false });
  });

  it('shows a first contact whose fingerprint it cannot read whole, with none', () => {
    const text = "The authenticity of host 'gpu-1.example.com (192.0.2.11)' can't be established.\nAre you sure you want to continue connecting (yes/no)? ";
    expect(classifyPrompt(ask(text), GPU_1)).toMatchObject({ kind: 'host-key', keyType: null, fingerprint: null, text });
  });

  it('reads a locked key on this Mac, and a password with the host that asks', () => {
    expect(classifyPrompt(ask(PASSPHRASE), BUILD_BOX)).toEqual({ kind: 'passphrase', origin: { kind: 'this-mac' }, key: '/Users/dev/.ssh/id_ed25519', again: false });
    expect(classifyPrompt(ask(PASSPHRASE, null, true), BUILD_BOX)).toMatchObject({ kind: 'passphrase', again: true });
    expect(classifyPrompt(ask("dev@192.0.2.10's password: "), BUILD_BOX)).toEqual({
      kind: 'password',
      origin: { kind: 'host', host: '192.0.2.10', destination: true },
      again: false,
    });
    expect(classifyPrompt(ask("dev@192.0.2.30's password: ", null, true), BUILD_BOX)).toEqual({
      kind: 'password',
      origin: { kind: 'host', host: '192.0.2.30', destination: false },
      again: true,
    });
  });

  it('reads the server’s envelope first: a challenge that imitates ssh’s own questions stays the server’s', () => {
    expect(classifyPrompt(ask('(dev@192.0.2.10) Verification code: '), BUILD_BOX)).toEqual({
      kind: 'challenge',
      origin: { kind: 'host', host: '192.0.2.10', destination: true },
      text: 'Verification code: ',
      again: false,
    });
    expect(classifyPrompt(ask(`(dev@192.0.2.10) ${PASSPHRASE}`), BUILD_BOX)).toMatchObject({ kind: 'challenge', text: PASSPHRASE });
    expect(classifyPrompt(ask(`(dev@192.0.2.10) ${FIRST_CONTACT_10_5}`), BUILD_BOX)).toMatchObject({ kind: 'challenge', text: FIRST_CONTACT_10_5 });
    expect(classifyPrompt(ask("(dev@192.0.2.10) dev@192.0.2.10's password: ", null, true), BUILD_BOX)).toMatchObject({ kind: 'challenge', again: true });
    // Even under a hint: the envelope is ssh's frame around a server's text, and it rules first.
    expect(classifyPrompt(ask('(dev@192.0.2.10) Touch the key', 'none'), BUILD_BOX)).toMatchObject({ kind: 'challenge' });
  });

  it('anchors ssh’s own forms: found inside a text they are not ssh’s, and what is not recognised is a server’s', () => {
    const inside = `Banner from the server. ${FIRST_CONTACT_10_5}`;
    expect(classifyPrompt(ask(inside), LOOPBACK)).toEqual({ kind: 'challenge', origin: { kind: 'unknown' }, text: inside, again: false });
    const trailing = `${FIRST_CONTACT_10_5}\nand more`;
    expect(classifyPrompt(ask(trailing), LOOPBACK)).toMatchObject({ kind: 'challenge', origin: { kind: 'unknown' } });
    expect(classifyPrompt(ask(`Note: ${PASSPHRASE}`), LOOPBACK)).toMatchObject({ kind: 'challenge', origin: { kind: 'unknown' } });
    expect(classifyPrompt(ask('Verification code: '), LOOPBACK)).toMatchObject({ kind: 'challenge', origin: { kind: 'unknown' }, text: 'Verification code: ' });
  });

  it('reads the hint for a notice and a confirmation, with ssh’s own text', () => {
    expect(classifyPrompt(ask('Confirm user presence for key ED25519-SK SHA256:x', 'none'), LOOPBACK)).toEqual({ kind: 'notice', text: 'Confirm user presence for key ED25519-SK SHA256:x' });
    expect(classifyPrompt(ask('Allow use of key /Users/dev/.ssh/id_ed25519?', 'confirm'), LOOPBACK)).toEqual({ kind: 'confirm', text: 'Allow use of key /Users/dev/.ssh/id_ed25519?' });
  });
});
