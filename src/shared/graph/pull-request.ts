// A pull request's name, and the kept fact of who created one (docs/doperpowers/specs/2026-12-22-pull-requests-design.md,
// Binding 7). The engine reports a change it sent out for review with the URL the command printed, for a creation as for
// a checkout, a push, an edit or a merge: only its word `created` makes a session the author, each creation is kept on
// its own, and a URL that is no pull request of github.com names none.
import * as z from 'zod';

// GitHub's own rules for the two halves, and no more: a name goes into a request's variables and, for the REST reads, a path.
export const REPOSITORY_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
export const RepositoryNameSchema = z.string().regex(REPOSITORY_NAME);
export const PullNumberSchema = z.number().int().positive().max(2_147_483_647);
export const PullRefSchema = z.strictObject({ repository: RepositoryNameSchema, number: PullNumberSchema });
export type PullRef = z.infer<typeof PullRefSchema>;

export const CreatedPullSchema = z.strictObject({ repository: RepositoryNameSchema, number: PullNumberSchema, at: z.string() });
export type CreatedPull = z.infer<typeof CreatedPullSchema>;

// GitHub reads a repository's name in any case, so one pull request has one key however its name was typed.
export const pullKey = ({ repository, number }: PullRef): string => `${repository.toLowerCase()}#${number}`;
export const pullUrl = ({ repository, number }: PullRef): string => `https://github.com/${repository}/pull/${number}`;

/** The pull request a github.com URL names, whatever page of it the URL opens; null for any other URL. */
export function pullOfUrl(text: string): PullRef | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') || url.port !== '' || url.username !== '') return null;
  const [, owner, name, kind, digits] = url.pathname.split('/');
  if (kind !== 'pull' || !/^[1-9][0-9]*$/.test(digits ?? '')) return null;
  const ref = PullRefSchema.safeParse({ repository: `${owner}/${name}`, number: Number(digits) });
  return ref.success ? ref.data : null;
}

/** `kept` with those of `added` it lacks, oldest first; `kept` itself where it lacks none. */
export function withCreated(kept: readonly CreatedPull[], added: readonly CreatedPull[]): readonly CreatedPull[] {
  const known = new Set(kept.map(pullKey));
  const fresh = added.filter((pull) => !known.has(pullKey(pull)) && known.add(pullKey(pull)));
  return fresh.length === 0 ? kept : [...kept, ...fresh];
}
