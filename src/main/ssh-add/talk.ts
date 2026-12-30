// What every run over SSH has to say to ssh and of it (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-
// design.md; RW11 H5): the person's host as a target, ssh's questions waiting for their answers, the answers taken out of
// whatever is told afterwards (A15), and a failure read for its reason. The run that adds a machine (run.ts) and the ones
// that keep one going (../upkeep/run.ts) each hold one.
import type { SshPromptShown } from '@shared/machine/ssh-prompt';
import { parseTypedTarget, type SshAsk, type SshPrompt, type SshTarget } from '../ssh';
import type { LinkHost } from './links';
import { isMachineFailure } from './types';

/** The shortest answer taken out of what the run says (A15). */
const SCRUB_MIN = 4;

/** A target that is not one (A7): no option, no whitespace, nothing but `[user@]host[:port]` typed. */
export class TargetRefused extends Error {}

export function targetOfHost(host: LinkHost): { target: SshTarget; host: string } {
  if ('alias' in host) {
    // A7: never an option, and no whitespace or control character in a name ssh is handed
    // eslint-disable-next-line no-control-regex
    if (!/^[^\s-][^\s]*$/.test(host.alias) || /[\0-\x1f\x7f]/.test(host.alias)) throw new TargetRefused(`${JSON.stringify(host.alias)} is not a host`);
    return { target: { kind: 'alias', alias: host.alias }, host: host.alias };
  }
  const typed = parseTypedTarget(host.typed);
  if (typed === null) throw new TargetRefused('Type a host as user@host or user@host:port.');
  return { target: { kind: 'typed', ...typed }, host: host.typed.trim() };
}

const SSH_REASONS = new Set(['no-such-host', 'unreachable', 'refused-port', 'auth', 'host-key-refused', 'host-key-changed', 'host-key-strict', 'cancelled', 'connection-lost']);
const sshFailureOf = (error: unknown): { reason: string; technical: string } | null =>
  typeof error === 'object' && error !== null && SSH_REASONS.has((error as { reason?: string }).reason ?? '') && typeof (error as { technical?: unknown }).technical === 'string' && !('values' in error)
    ? (error as { reason: string; technical: string })
    : null;

/** What a run may say of an error before the code was written: §12's reason, its values and the program's text. */
export function failureOf(error: unknown): { reason: string; values: Record<string, string>; technical: string } {
  if (isMachineFailure(error)) return { reason: error.reason, values: error.values, technical: error.technical };
  const ssh = sshFailureOf(error);
  if (ssh !== null) return { reason: ssh.reason, values: {}, technical: ssh.technical };
  return { reason: 'connection-lost', values: {}, technical: error instanceof Error ? error.message : String(error) };
}

/**
 * A changed key's entry as ssh checked it, for the command that removes it: the identity from ssh's "Host key for
 * <host> has changed" (`[host]:port` off port 22, the HostName an alias leads to) and the file from its "Offending … key
 * in <file>:<line>", which may be one the config names. Both or neither: where ssh's text does not name both (it was cut
 * to the matched words once an answer was given, A15), nothing is guessed, and the sheet shows no command.
 */
export const hostKeyValues = (reason: string, technical: string): Record<string, string> => {
  if (reason !== 'host-key-changed') return {};
  const hostname = /^Host key for (\S+) has changed and you have requested strict checking/m.exec(technical)?.[1];
  const file = /^Offending .*\bkey in (.+):\d+\s*$/m.exec(technical)?.[1];
  return hostname === undefined || file === undefined ? {} : { hostname, file };
};

type Ask = { id: number; prompt: SshPrompt; resolve(answer: string | null): void };
export interface Talk {
  ask: SshAsk;
  /** The question open now. */
  prompt(): SshPromptShown | null;
  answer(prompt: number, answer: string | null): void;
  /** The last question answered with a cancel, whose origin names a refused host key. */
  refusedOrigin(): string | null;
  /**
   * A15: `text` with every answer given on the run taken out, as typed and as JSON escapes it (a quote or a backslash in
   * it), the longest first, so one inside another leaves no half of it. What the machine prints before it is clipped goes
   * through it whole, so that no clip can cut an answer in two; the bytes themselves are read as they are, since an answer
   * can be part of a real path.
   */
  scrub(text: string): string;
  /** Every question still open ends with nothing. */
  end(): void;
  /** With the connection gone nothing more comes back from the machine to scrub, so the answers go (A15). */
  forget(): void;
}

let prompts = 0; // ids of one app, whichever run asks

/** `live`: the run still takes answers; `changed`: the question open now is another. */
export function createTalk({ live, changed }: { live(): boolean; changed(): void }): Talk {
  const asks: Ask[] = [];
  const answers = new Set<string>();
  let refusedOrigin: string | null = null;
  return {
    ask: (prompt, withdrawn) =>
      new Promise<string | null>((resolve) => {
        const entry: Ask = { id: ++prompts, prompt, resolve };
        const settle = (answer: string | null) => {
          const i = asks.indexOf(entry);
          if (i < 0) return;
          asks.splice(i, 1);
          resolve(answer);
          if (live()) changed();
        };
        entry.resolve = settle;
        if (withdrawn.aborted || !live()) return resolve(null);
        withdrawn.addEventListener('abort', () => settle(null), { once: true });
        asks.push(entry);
        if (asks.length === 1) changed();
      }),
    prompt: () => (asks[0] === undefined ? null : ({ ...asks[0].prompt, id: asks[0].id } as SshPromptShown)),
    answer(prompt, answer) {
      const asked = asks.find((a) => a.id === prompt);
      if (asked === undefined) return;
      if (answer === null && asked.prompt.kind === 'host-key' && asked.prompt.origin.kind === 'host') refusedOrigin = asked.prompt.origin.host;
      // an answer that cannot be told from ordinary words (a reply of a few characters) would take those words out of every
      // text, so only one of SCRUB_MIN characters or more is held; a password or passphrase that short is no secret
      const secret = asked.prompt.kind === 'password' || asked.prompt.kind === 'passphrase' || asked.prompt.kind === 'challenge';
      if (secret && answer !== null && answer.length >= SCRUB_MIN) answers.add(answer);
      asked.resolve(answer);
    },
    refusedOrigin: () => refusedOrigin,
    scrub(text) {
      const forms = [...answers].flatMap((answer) => [answer, JSON.stringify(answer).slice(1, -1)]);
      let out = text;
      for (const form of [...new Set(forms)].sort((a, b) => b.length - a.length)) out = out.split(form).join('[an answer]');
      return out;
    },
    end: () => asks.splice(0).forEach((ask) => ask.resolve(null)),
    forget: () => answers.clear(),
  };
}
