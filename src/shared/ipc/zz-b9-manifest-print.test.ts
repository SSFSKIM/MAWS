// TEMPORARY (B9 M2): prints the entries of this build's wire manifest that differ from the committed one, as
// formatManifest writes them, into the failure's message, so the gate's report carries them. Removed before the report.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REGISTRY } from './registry';
import { wireManifestOf, type WireManifest } from './wire';

describe('B9 M2 manifest print', () => {
  it('prints the changed entries', () => {
    const committed = JSON.parse(readFileSync(fileURLToPath(new URL('./wire-manifest.json', import.meta.url)), 'utf8')) as WireManifest;
    const current = wireManifestOf(REGISTRY);
    const lines = Object.entries(current.entries)
      .filter(([name, entry]) => JSON.stringify(committed.entries[name]) !== JSON.stringify(entry))
      .map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`);
    const gone = Object.keys(committed.entries).filter((name) => !(name in current.entries));
    expect(`B9-MANIFEST-BEGIN\n${lines.join(',\n')}\nGONE ${JSON.stringify(gone)}\nB9-MANIFEST-END`).toBe('');
  });
});
