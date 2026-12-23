// The live check's recording step (e2e/sheet-live.rig.ts): a transcript scrubbed as test/fixtures/lane-a/README.md
// describes, with the account's and the machine's names taken out of free text as well as metadata.
import { describe, expect, it } from 'vitest';
import { remainingNames, scrubTranscript, type ScrubNames } from './transcript-scrub';

const NAMES: ScrubNames = { project: '/private/tmp/qsl.Ab12/work', scratch: '/private/tmp/qsl.Ab12', home: '/Users/kim', account: 'kim', host: 'Kims-Studio.local' };
const row = (fields: Record<string, unknown>) => ({ uuid: 'u', parentUuid: null, ...fields });

describe('scrubTranscript', () => {
  it('rewrites the paths, the account and the machine in every string, free text included', () => {
    const [out] = scrubTranscript([row({
      type: 'user', cwd: '/private/tmp/qsl.Ab12/work',
      message: { role: 'user', content: [{ type: 'tool_result', content: 'drwxr-xr-x  5 kim  staff  160 Nov 27 22:04 .\n-rw-r--r--  1 kim  staff  122 README.md\nkim@Kims-Studio.local:/Users/kim/x' }] },
      toolUseResult: { stdout: 'total 8\n-rw-r--r--  1 kim  staff  38 routes.csv\nsee /private/tmp/qsl.Ab12/s/bridge on Kims-Studio' },
    })], NAMES);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/kim|Kims-Studio|qsl\.Ab12|private\/tmp/);
    expect(out!.cwd).toBe('/work/demo');
    expect(text).toContain('1 me  staff  122 README.md');
    expect(text).toContain('me@studio:/Users/me/x');
    expect(text).toContain('see /work/scratch/s/bridge on studio');
  });
});

describe('remainingNames', () => {
  it('names each place the account, the machine or a scratch path still stands', () => {
    expect(remainingNames('{"a":"ok"}', NAMES)).toEqual([]);
    expect(remainingNames('{"a":"by kim on Kims-Studio.local in /private/tmp/qsl.Ab12"}', NAMES)).toEqual(['kim', 'Kims-Studio', 'qsl.Ab12']);
  });
});
