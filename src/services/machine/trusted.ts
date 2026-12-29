// Whether the engine trusts a folder, as the Git service asks before each read that could run something of the
// repository's (RW9 F4; ../git/untrusted-reads.ts). It is the trust key and the store of ../sessions/trust.ts, the
// repository found from Git's own files, so no Git runs to learn whether Git may. A yes is kept for TRUSTED_KEPT_MS: the
// store is a large file the engine rewrites all the time, and every watched status asks.
import { guardedFiles } from '@shared/machine/git-reads';
import type { Home } from '@shared/machine/home-folders';
import type { Trusted } from '../git/untrusted-reads';
import { trustedKeyOf } from '../sessions/trust';
import { setupRepoDirs } from './setup';

export const TRUSTED_KEPT_MS = 60_000;

/** `env`: the environment the engine gets, which says where its store is. */
export function trustedBy({ env, where, now = Date.now }: { env: () => NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv>; where: Home; now?: () => number }): Trusted {
  const repo = setupRepoDirs(guardedFiles(where, () => true)); // Git itself reads there next
  const git = () => Promise.reject(new Error('the trust key is read without Git'));
  const yes = new Map<string, number>();
  return async (directory) => {
    const until = yes.get(directory);
    if (until !== undefined && now() < until) return true;
    yes.delete(directory);
    let trusted: boolean;
    try {
      trusted = (await trustedKeyOf(directory, { git, env: await env(), repo })).trusted;
    } catch {
      return false; // no store that can be read, or no repository with a work tree
    }
    if (trusted) yes.set(directory, now() + TRUSTED_KEPT_MS);
    return trusted;
  };
}
