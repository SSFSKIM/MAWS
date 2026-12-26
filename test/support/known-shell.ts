// A login shell that has answered, as the consumers of `LoginShell` are given it (a daemon included): its environment, or
// one still to come.
import type { Environment, LoginShell, ShellSource } from '@shared/host/shell-env';

export function knownShell(env: Environment | Promise<Environment> | (() => Environment)): ShellSource & Pick<LoginShell, 'askAgain' | 'onMoved'> {
  const read = async () => (typeof env === 'function' ? env() : env);
  return { read, lasting: read, answered: () => true, onAnswer: () => () => {}, askAgain: () => {}, onMoved: () => {} };
}

/** A login shell a busy Mac has not started yet: `known` is what is had meanwhile, until `answer` says its own. */
export function busyShell(known: Environment): ShellSource & { answer(env: Environment): void } {
  let own: Environment | null = null;
  const listeners = new Set<() => void>();
  const read = async () => own ?? known;
  return {
    read,
    lasting: read,
    answered: () => own !== null,
    onAnswer(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    answer(env) {
      own = env;
      for (const listener of [...listeners]) listener();
    },
  };
}
