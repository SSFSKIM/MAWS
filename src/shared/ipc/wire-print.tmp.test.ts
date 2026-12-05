// TEMPORARY (removed before the milestone's report): prints the wire manifest's entries that differ from the committed
// one, as wire.test.ts would write them, so they can be taken from the gate's log.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import { REGISTRY } from './registry';
import { wireManifestOf, type WireManifest } from './wire';

describe('the manifest entries to write', () => {
  it('prints them', () => {
    const committed = JSON.parse(readFileSync(fileURLToPath(new URL('./wire-manifest.json', import.meta.url)), 'utf8')) as WireManifest;
    const current = wireManifestOf(REGISTRY);
    const lines = Object.entries(current.entries)
      .filter(([name, entry]) => JSON.stringify(committed.entries[name]) !== JSON.stringify(entry))
      .map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`);
    const gone = Object.keys(committed.entries).filter((name) => !(name in current.entries));
    const text = `MANIFEST-BEGIN\n${lines.join(',\n')}\nGONE ${JSON.stringify(gone)}\nCAPS ${JSON.stringify(current.capabilities)}\nMANIFEST-END`;
    process.stdout.write(`${text}\n`);
    throw new Error(text);
  });
});
