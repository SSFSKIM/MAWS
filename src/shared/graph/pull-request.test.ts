import { describe, expect, it } from 'vitest';
import { PullRefSchema, pullKey, pullOfUrl } from './pull-request';

describe('a pull request by its URL', () => {
  it('reads the pull request of any of its pages on github.com', () => {
    for (const tail of ['', '/', '/files', '/files#diff-0', '#issuecomment-1', '?w=1', '/commits/abc'])
      expect(pullOfUrl(`https://github.com/some-owner/some.repo_1/pull/12${tail}`)).toEqual({ repository: 'some-owner/some.repo_1', number: 12 });
  });

  it('is none for another host, another page, or a name GitHub gives nothing', () => {
    for (const url of [
      'https://github.example/o/r/pull/1', 'https://github.com.example/o/r/pull/1', 'http://github.com/o/r/pull/1', 'https://x@github.com/o/r/pull/1',
      'https://github.com/o/r/issues/1', 'https://github.com/o/r/pull/0', 'https://github.com/o/r/pull/01', 'https://github.com/o/r/pull/1e3',
      'https://github.com/-o/r/pull/1', 'https://github.com/o/../pull/1', 'https://github.com/o/r%2Fx/pull/1', 'https://github.com/o/r', 'nothing',
    ]) expect(pullOfUrl(url), url).toBeNull();
  });
});

it('takes no repository a path or an option could hide in', () => {
  for (const repository of ['o', 'o/', '/r', 'o/r/x', 'o/..', 'o/.', '--repo/x', 'o/r?x', 'o/r#1', 'o/r ', 'o /r', '../r', 'o/r\n'])
    expect(PullRefSchema.safeParse({ repository, number: 1 }).success, repository).toBe(false);
  expect(PullRefSchema.safeParse({ repository: 'o/.github', number: 1 }).success).toBe(true);
});

it('is one key however the name is typed', () => {
  expect(pullKey({ repository: 'Owner/Repo', number: 3 })).toBe(pullKey({ repository: 'owner/repo', number: 3 }));
});
