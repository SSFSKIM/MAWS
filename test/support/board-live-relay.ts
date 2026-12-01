// The Task Board's live run's look at ClaudeUsage's relay before it spends anything (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, M5, step 0): a GET of `/api/hello` made in this process, bounded, to a
// loopback address only, so no command runs with the runner's environment or reads its configuration
// (relay-health.ts's curl inherits both, which suits a spec's collection, not a run whose every home is scratch).
import { request } from 'node:http';

/** Why the relay cannot serve the run, or null when it answers 200 within `ms`. */
export function relayDown(url: string, ms = 5_000): Promise<string | null> {
  let target: URL;
  try {
    target = new URL('/api/hello', url);
  } catch {
    return Promise.resolve(`the relay's address ${url} is no URL`);
  }
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') return Promise.resolve(`the relay's address ${url} is not http on 127.0.0.1`);
  return new Promise((done) => {
    const req = request(target, { method: 'GET', timeout: ms, agent: false }, (res) => {
      res.resume();
      done(res.statusCode === 200 ? null : `the relay at ${url} answered ${res.statusCode}: start ClaudeUsage`);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', (error) => done(`the relay at ${url} is unavailable (${error.message}): start ClaudeUsage`));
    req.end();
  });
}
