// What a call's words and its result say (inflect.ts, shell.ts, outcome.ts): the sentences, the failures and the facts.
// Every command and output here is invented.
import { describe, expect, it } from 'vitest';
import { doing, past } from './inflect';
import { readShell, reasonOf, testsOf } from './outcome';
import { answersNone, commandKind, covers, endsAsking, exitIsItsOwn, subjectsOf } from './shell';

describe('a description in the past and in progress', () => {
  it.each([
    ['Write a failing test for empty dates', 'Wrote a failing test for empty dates', 'Writing a failing test for empty dates'],
    ['Commit and push the fix', 'Committed and pushed the fix', 'Committing and pushing the fix'],
    ['Check the types, then run the tests', 'Checked the types, then ran the tests', 'Checking the types, then running the tests'],
    ['Copy the logs and build artifacts', 'Copied the logs and build artifacts', 'Copying the logs and build artifacts'], // "build" is a noun here
    ['Record the counts and check test progress', 'Recorded the counts and checked test progress', 'Recording the counts and checking test progress'],
    ['Fix the wording, commit, push, and open PR for the table', 'Fixed the wording, committed, pushed, and opened PR for the table', 'Fixing the wording, committing, pushing, and opening PR for the table'],
    ['Read the import log and report header', 'Read the import log and report header', 'Reading the import log and report header'],
    ['Fix the parser, then build and test', 'Fixed the parser, then built and tested', 'Fixing the parser, then building and testing'],
    ['Re-run the suite', 'Re-ran the suite', 'Re-running the suite'],
    ['Type-check the renderer', 'Type-checked the renderer', 'Type-checking the renderer'],
    ['Tie the ends', 'Tie the ends', 'Tie the ends'], // no known verb: as written
    ['Test results of last night', 'Tested results of last night', 'Testing results of last night'],
    ['빌드를 확인', '빌드를 확인', '빌드를 확인'],
  ])('%s', (base, done, now) => {
    expect(past(base)).toBe(done);
    expect(doing(base)).toBe(now);
  });
});

describe('what a command does', () => {
  it.each([
    ['cat src/a.ts | head -20', 'read'], ['git status --short && git log -3', 'read'], ['npm run typecheck 2>&1 | tail -5', 'check'], ['cd app && npm test', 'check'],
    ['git add -A && git commit -m "Keep rows; fix dates"', 'change'], ['sed -i "" s/a/b/ x.ts', 'change'], ['sed -n 1,20p x.ts', 'read'], ['node scripts/seed.mjs', 'other'],
    ['cat > notes.txt <<\'EOF\'\ngit push\nEOF', 'change'], ['rg x src > /tmp/out.txt 2>/dev/null; cat a 2>&1 >/dev/null', 'read'], ['npm test | tee run.log', 'check'], ['git -C ../app status', 'read'], ['git worktree add ../b', 'change'], ['git branch -a', 'read'], ['gh api -X DELETE repos/acme/app/labels/x', 'change'], ['FOO=1 time npx vitest run', 'check'], ['', 'other'],
  ])('%s', (command, kind) => expect(commandKind(command)).toBe(kind));

  it('takes an empty search and a comparison as answers, alone or at the end of a pipe', () => {
    expect(answersNone('rg -n "empty date" src')).toBe('search');
    expect(answersNone('git log --oneline | grep dates')).toBe('search');
    expect(answersNone('grep -q x a.txt && npm run build')).toBeNull();
    expect(answersNone('cd app && diff a.txt b.txt')).toBe('compare');
  });

  it('takes an exit 1 as an answer only where the last step asked', () => {
    expect(endsAsking('npm run seed; grep -c dates out.txt')).toBe(true);
    expect(endsAsking('for f in a b; do cat $f; done; [ -f old.txt ] && grep x old.txt')).toBe(true);
    expect(endsAsking("ssh box 'uptime; pgrep -f importer'")).toBe(true);
    expect(endsAsking('npm run seed && grep -c dates out.txt')).toBe(false);
    expect(endsAsking('set -e; npm run seed; grep dates out.txt')).toBe(false);
    expect(endsAsking('grep dates out.txt; npm run seed')).toBe(false);
  });

  it('answers a failed check with the same check, or one over more', () => {
    const answers = (later: string, earlier: string) => covers(subjectsOf(later)[0]!, subjectsOf(earlier)[0]!);
    expect(answers('npm run typecheck', 'npm run typecheck -- --pretty')).toBe(true);
    expect(answers('npx vitest run', 'npx vitest run src/rows.test.ts')).toBe(true);
    expect(answers('npx vitest run src/other.test.ts', 'npx vitest run src/rows.test.ts')).toBe(false);
    expect(answers('npx vitest run src/rows.test.ts', 'npx vitest run')).toBe(false);
    expect(answers('npx vitest run -t dates', 'npx vitest run')).toBe(false);
    expect(answers('npm run lint', 'npm run typecheck')).toBe(false);
    expect(answers('cd b && npm test', 'cd a && npm test')).toBe(false);
    expect(answers('git push --force origin main', 'git push origin main')).toBe(false);
    expect(subjectsOf('git push --dry-run origin main')).toEqual([]);
    expect(answers('npx vitest run a.test.ts', 'npx vitest run a.test.ts b.test.ts')).toBe(false);
    expect(answers('npx vitest run b.test.ts a.test.ts', 'pnpm exec vitest run a.test.ts --reporter dot')).toBe(true);
    expect(answers('make check', 'make check lint')).toBe(false);
    expect(answers('npx vitest run --changed', 'npx vitest run')).toBe(false);
    expect(answers('npx playwright test --shard=1/4', 'npx playwright test')).toBe(false);
    expect(answers('npx vitest run', 'npx vitest run --config e2e.config.ts')).toBe(false);
  });

  it('knows when another step took the exit code', () => {
    expect(exitIsItsOwn('cd app && npm test')).toBe(true);
    expect(exitIsItsOwn('npm test | tail -3')).toBe(false);
    expect(exitIsItsOwn('set -o pipefail; npm test | tail -3')).toBe(true);
    expect(exitIsItsOwn('npm test; echo done')).toBe(false);
    expect(exitIsItsOwn('npm run typecheck; npm test')).toBe(false);
    expect(exitIsItsOwn('cd app || exit 1; npm test')).toBe(true);
    expect(exitIsItsOwn('npm test || true')).toBe(false);
  });
});

describe('why a call failed', () => {
  it.each([
    ['src/import/table.tsx(41,7): error TS2554: Expected 2 arguments, but got 1.\nFound 1 error.', 'Expected 2 arguments, but got 1'],
    ['> app@1.0.0 sign\n> node sign.mjs\n\nerror: The signing certificate “Acme Inc.” expired on 2026-12-20.\n        Renew it.', 'The signing certificate “Acme Inc.” expired on 2026-12-20'],
    ['npm error code ENOENT\nnpm error syscall open\nnpm error path /x/package.json\nnpm error enoent Could not read package.json', 'enoent Could not read package.json'],
    ['Traceback (most recent call last):\n  File "a.py", line 3, in <module>\n    main()\nValueError: no date in row 4', 'ValueError: no date in row 4'],
    ['String to replace not found in file.', 'String to replace not found in file'],
    ['Command timed out after 2m 0.0s', 'Command timed out after 2m 0.0s'],
    ['{"error":{"message":"The team does not exist."}}', 'The team does not exist'],
    ['Traceback (most recent call last):\n  File "a.py", line 3, in <module>\n    main()\nsubprocess.TimeoutExpired: Command [\'seed\'] timed out after 30 seconds\n', "TimeoutExpired: Command ['seed'] timed out after 30 seconds"],
    ['RowTests.swift:12: error: -[AppTests.RowTests testDates] : XCTAssertEqual failed: ("1") is not equal to ("2")', 'XCTAssertEqual failed: ("1") is not equal to ("2")'],
    ["FileNotFoundError: [Errno 2] No such file or directory: '/srv/acme/exports/2026-12-20/nightly/rows/parsed.csv'", "FileNotFoundError: No such file or directory: '…/rows/parsed.csv'"],
    ["make: *** No rule to make target 'seed'.  Stop.", "No rule to make target 'seed'"],
    ['The importer stopped at row 4', 'The importer stopped at row 4'],
  ])('%#', (text, reason) => expect(reasonOf(text)).toBe(reason));
  it('reads a line of a megabyte at once', () => {
    const from = performance.now();
    expect(reasonOf(`${'a'.repeat(1_000_000)}\nerror: the bundle is too large`)).toBe('the bundle is too large');
    expect(performance.now() - from).toBeLessThan(2000);
  });
  it('says nothing for a text that says nothing', () => {
    expect(reasonOf('Exit code 1\n\n---')).toBeNull();
    expect(reasonOf('rows 1 to 40\nrows 41 to 80\nrows 81 to 120')).toBeNull();
    expect(reasonOf('3f2a9c1 Keep rows')).toBeNull();
  });
});

describe('a test run', () => {
  it.each([
    [' Test Files  3 passed (3)\n      Tests  412 passed (412)', 412, 0], [' Tests  2 failed | 410 passed | 3 skipped (415)', 410, 2],
    ['Tests:       1 failed, 3 passed, 4 total', 3, 1], ['===== 2 failed, 10 passed, 1 warning in 3.20s =====', 10, 2],
    ['test result: ok. 10 passed; 0 failed; 0 ignored\ntest result: ok. 5 passed; 0 failed; 0 ignored', 15, 0],
    ['  2 failed\n    [chromium] › a.spec.ts\n  14 passed (30.1s)', 14, 2], ['# tests 5\n# pass 4\n# fail 1', 4, 1], ['  12 passing (3s)\n  1 failing', 12, 1], [' 10 pass\n 0 fail', 10, 0],
    ['Executed 12 tests, with 1 failure (0 unexpected) in 0.4 seconds', 11, 1],
  ])('%#', (text, passed, failed) => expect(testsOf(text)).toEqual({ passed, failed }));
  it('is not counted where two runs of one output disagree, or where there is none', () => {
    expect(testsOf('Tests  1 failed | 4 passed (5)\nTests  5 passed (5)')).toBeNull();
    expect(testsOf('412 rows passed through')).toBeNull();
  });
});

describe('a shell call', () => {
  it('fails by its tests whatever its exit code, and never by a search that found nothing', () => {
    expect(readShell('npm test | tail -3', ' Tests  2 failed | 410 passed (412)', false)).toEqual({ tests: { passed: 410, failed: 2 }, reason: '2 tests failed' });
    const loaded = ' Test Files  1 failed | 3 passed (4)\n      Tests  20 passed (20)';
    expect(readShell('npm test 2>&1 | tail -5', loaded, false)).toEqual({ reason: '1 test file failed' });
    expect(readShell('npm test 2>&1 | tail; echo "exit ${PIPESTATUS[0]}"', ' Tests  20 passed (20)\nexit 1', false).reason).toBe('ended with code 1');
    expect(readShell('npx vitest run | tail -3; npx tsc --noEmit | tail', ' Tests  20 passed (20)\na.ts(1,2): error TS2322: Type "x" is not assignable.', false).reason).toBe('Type "x" is not assignable');
    expect(readShell('cat a.ts; npx tsc --noEmit | tail -3; tail -2 run.log', '.catch((error: unknown) => show(error))\na.ts(1,2): error TS2322: Type "x" is not assignable.', false).reason).toBe('Type "x" is not assignable');
    for (const said of ['error during build:', '✗ Build failed in 812ms', 'Failed to compile.', '/x/A.swift:3:5: error: no such module', '** BUILD FAILED **', 'make: *** [build] Error 2'])
      expect(readShell('npm run build 2>&1 | tail -5', `bundling\n${said}`, false).reason, said).toBeDefined();
    expect(readShell('curl -s -w "HTTP status %{http_code}\\n" localhost; echo "exit $?"', 'HTTP status 200\nexit 0', false).reason).toBeUndefined();
    expect(readShell('npm run seed; echo "status: $?"', 'rows\nstatus: 3', false).reason).toBeDefined();
    expect(readShell('rg dates src', 'Exit code 1', true)).toEqual({ none: 'no matches' });
    expect(readShell('rg dates src', 'Exit code 2\nrg: src: No such file or directory', true).reason).toContain('No such file');
    expect(readShell('npm run typecheck 2>&1 | tail -2', 'a.ts(1,2): error TS2322: Type "x" is not assignable.', false).reason).toBe('Type "x" is not assignable');
    expect(readShell('npm run build 2>&1 | tail -2; echo "exit ${PIPESTATUS[0]}"', 'nothing to show\nexit 2', false).reason).toBe('nothing to show');
  });
  it('does not fail by a pipe that closed early, or by a last step that only asked', () => {
    expect(readShell('git log --format=%h | head -1', 'Exit code 141\n3f2a9c1', true)).toEqual({ fine: true });
    expect(readShell('npm run seed; grep -c dates out.txt', 'Exit code 1\n0', true)).toEqual({ fine: true, hidden: true });
    expect(readShell('npm run typecheck | tail -3; grep x out.txt', 'Exit code 1\na.ts(1,2): error TS2322: Type "x" is not assignable.', true).reason).toBe('Type "x" is not assignable');
    expect(readShell('uname -a; ls exports', 'Exit code 1\nstudio\nls: exports: No such file or directory', true)).toEqual({ fine: true });
    expect(readShell('npm run seed', 'Exit code 3\nrow 1 of 40\nrow 2 of 40', true)).toEqual({ reason: 'ended with code 3' });
  });
  it('counts no tests of a log it only reads, and says where it cannot tell how a check went', () => {
    expect(readShell('tail -5 run.log', ' Tests  412 passed (412)', false)).toEqual({});
    expect(readShell('npm run typecheck 2>&1 | tail -2', 'done', false)).toEqual({ hidden: true });
  });
  it('says what landed only where the output shows it', () => {
    expect(readShell('gh pr create --title "Keep rows" --body-file b.md', 'https://github.com/acme/app/pull/214', false)).toEqual({ landed: { kind: 'pr', label: 'Opened pull request', name: `#${214}`, rest: 'Keep rows', url: 'https://github.com/acme/app/pull/214' } });
    expect(readShell('gh pr create --fill', 'a pull request for this branch already exists:\nhttps://github.com/acme/app/pull/9', false)).toEqual({});
    expect(readShell('gh pr merge 9 --auto', '', false)).toEqual({});
    expect(readShell("task assign-human --class account --title 'Renew the certificate' --body-file - <<'EOF'\nsteps\nEOF", 't12 blocking "Renew the certificate"', false).landed).toEqual({ kind: 'task', label: 'Put a task on your board:', name: 'Renew the certificate', task: 't12' });
    expect(readShell("task assign-human --class account --title 'Renew the certificate' | tail -1", 'the board is off', false).landed).toBeUndefined();
    expect(readShell('gh pr merge 9', '✓ Merged pull request acme/app#9 (Keep rows)', false).landed).toEqual({ kind: 'merge', label: 'Merged pull request', name: '#9', url: 'https://github.com/acme/app/pull/9' });
    expect(readShell('gh pr create --fill 2>/dev/null || gh pr view --json url --jq .url', 'https://github.com/acme/app/pull/9', false).landed).toBeUndefined();
    expect(readShell('git pull --rebase && git push', '   1a2b3c4d..5e6f7a8b  main       -> origin/main\nEverything up-to-date', false).landed).toBeUndefined();
    expect(readShell('git push origin main', 'To x\n   1a2b3c4d..5e6f7a8b  main -> main', false).landed).toEqual({ kind: 'push', label: 'Pushed', name: 'main' });
  });
  it('reads a push git refused behind a pipe as a failure, unless a later one went through', () => {
    const refused = ' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs';
    expect(readShell('git push 2>&1 | tail -3', refused, false).reason).toBe('Push rejected: fetch first');
    expect(readShell('git push || (git pull --rebase && git push)', `${refused}\n   1a2b3c4d..5e6f7a8b  main -> main`, false).reason).toBeUndefined();
    expect(readShell('git push 2>&1 | tail -5; git fetch origin', `${refused}\n   1a2b3c4d..5e6f7a8b  main       -> origin/main`, false).reason).toBe('Push rejected: fetch first');
  });
});
