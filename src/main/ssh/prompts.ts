// What ssh asks, and who is asking (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3,
// A13; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// ssh gives the askpass helper only text and a hint (SSH_ASKPASS_PROMPT). The rows are tried in A13's order and the first
// that fits rules. A server writes the text of its own challenges, and it must never make this Mac's dialog read as one
// of ssh's own questions ("unlock your local key", "trust this host"): so ssh's envelope around a server's question,
// "(user@host) ", is recognised first, before the body is read at all, and ssh's own forms are anchored to the start of
// the text or to the whole of it, never found inside it. Anything not recognised is a server's question, origin unknown.
//
// The origin is the host the text names. A jump host's questions come through the same helper, so the destination is
// told apart by name and port: the names ssh uses for it (its HostName, and its HostKeyAlias where one is set) and the
// port of its evaluation. A first contact names `[host]:port` for a port other than 22, and its name is kept as ssh
// wrote it. A password or a challenge names no port: a jump on the destination's own address reads as the destination.
import type { PromptOrigin, SshPrompt } from './types';

export type PromptContext = { destination: { names: string[]; port: number }; keepsHostKeys: boolean };

const ENVELOPE = /^\((\S+)@([^\s@()]+)\) /;
const FIRST_CONTACT_START = "The authenticity of host '";
const FIRST_CONTACT_END = /\nAre you sure you want to continue connecting \(yes\/no(?:\/\[fingerprint\])?\)\? ?$/;
const FIRST_CONTACT_NAME = /^The authenticity of host '(\S+) \(/;
const FINGERPRINT = /^(\S+) key fingerprint is:? (\S+?)\.?$/m;
const PASSPHRASE = /^Enter passphrase for key '([\s\S]*)': ?$/;
const PASSWORD = /^(\S+)@([^\s@]+)'s password: ?$/;

export function classifyPrompt(question: { text: string; hint: string | null; again: boolean }, context: PromptContext): SshPrompt {
  const { text, hint, again } = question;
  const isDestination = (host: string, port: number | null) =>
    context.destination.names.some((name) => name.toLowerCase() === host.toLowerCase()) && (port === null || port === context.destination.port);
  const hostOrigin = (name: string, host: string, port: number | null): PromptOrigin => ({ kind: 'host', host: name, destination: isDestination(host, port) });

  const envelope = ENVELOPE.exec(text);
  if (envelope) return { kind: 'challenge', origin: hostOrigin(envelope[2]!, envelope[2]!, null), text: text.slice(envelope[0].length), again };
  if (hint === 'none') return { kind: 'notice', text };
  if (hint === 'confirm') return { kind: 'confirm', text };

  if (text.startsWith(FIRST_CONTACT_START) && FIRST_CONTACT_END.test(text)) {
    const name = FIRST_CONTACT_NAME.exec(text)?.[1] ?? null;
    const bracketed = name === null ? null : /^\[(.+)\]:([0-9]+)$/.exec(name);
    const origin: PromptOrigin = name === null ? { kind: 'unknown' } : bracketed ? hostOrigin(name, bracketed[1]!, Number(bracketed[2])) : hostOrigin(name, name, 22);
    const fingerprint = FINGERPRINT.exec(text);
    return {
      kind: 'host-key',
      origin,
      keyType: fingerprint?.[1] ?? null,
      fingerprint: fingerprint?.[2] ?? null,
      kept: origin.kind === 'host' && origin.destination ? context.keepsHostKeys : null,
      text,
    };
  }

  const passphrase = PASSPHRASE.exec(text);
  if (passphrase) return { kind: 'passphrase', origin: { kind: 'this-mac' }, key: passphrase[1]!, again };
  const password = PASSWORD.exec(text);
  if (password) return { kind: 'password', origin: hostOrigin(password[2]!, password[2]!, null), again };
  return { kind: 'challenge', origin: { kind: 'unknown' }, text, again };
}
