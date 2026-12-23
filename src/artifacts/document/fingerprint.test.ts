// Schema parity in CI (D4 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md): the schema module's fingerprint
// (names, attributes and defaults, content and mark expressions, every mark's Yjs storage key) equals the committed
// fingerprint.json. A difference is a change to what stored documents mean: deliberate ones regenerate the file.
import { describe, expect, it } from 'vitest';
import { fingerprintUpdateRequested, readFingerprintFile, writeFingerprintFile } from '../../../test/support/fingerprint-file';
import { fingerprintJSON } from './fingerprint';

const REGENERATE = 'MAWS_UPDATE_FINGERPRINT=1 pnpm -C <worktree> exec vitest run src/artifacts/document/fingerprint.test.ts';

describe('the schema fingerprint', () => {
  it('equals the committed fingerprint.json', () => {
    const current = fingerprintJSON();
    const committed = readFingerprintFile();
    if (fingerprintUpdateRequested()) {
      expect(current, 'MAWS_UPDATE_FINGERPRINT=1, but the fingerprint is unchanged: nothing to regenerate').not.toBe(committed);
      writeFingerprintFile(current);
      return;
    }
    expect(
      JSON.parse(current),
      `The document schema's fingerprint changed: stored documents would be read under different keys or content rules. If the change is deliberate (a normalization of stored documents is planned), regenerate with: ${REGENERATE}`,
    ).toEqual(committed == null ? null : JSON.parse(committed));
    expect(current, 'fingerprint.json is not in its canonical form: regenerate it').toBe(committed);
  });
});
