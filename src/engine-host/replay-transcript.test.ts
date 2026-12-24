// P3-F L242: a replayed session's transcript is written only into the e2e's scratch store under C10's replay seam, never
// the owner's `~/.claude`.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replayTranscriptProjects } from './replay-transcript';

const made: string[] = [];
const scratch = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return realpathSync(dir); // as the gate names the store: its real path
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the replay transcript store (the e2e scratch store under C10’s seam only)', () => {
  const seam = (config: string | undefined, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ MAWS_E2E: '1', MAWS_E2E_REPLAY_FIXTURES: 'a.jsonl', ...(config !== undefined && { CLAUDE_CONFIG_DIR: config }), ...extra });

  it('names the scratch store, and none outside C10’s seam, without a config home, or for one that is not under the temporary directory', () => {
    const config = scratch('maws-replay-config-');
    expect(replayTranscriptProjects(seam(config))).toBe(join(config, 'projects'));
    expect(replayTranscriptProjects(seam(config, { MAWS_E2E: undefined }))).toBeNull();
    expect(replayTranscriptProjects(seam(config, { MAWS_E2E_REPLAY_FIXTURES: '' }))).toBeNull();
    expect(replayTranscriptProjects(seam(undefined))).toBeNull(); // the engine would read ~/.claude
    expect(replayTranscriptProjects(seam(join(homedir(), '.claude')))).toBeNull(); // named, but the owner's
    expect(replayTranscriptProjects(seam(join(config, 'not-made')))).toBeNull(); // no such directory to prove
    expect(replayTranscriptProjects(seam(config), scratch('maws-replay-elsewhere-'))).toBeNull(); // not under the temporary directory given
  });
});
