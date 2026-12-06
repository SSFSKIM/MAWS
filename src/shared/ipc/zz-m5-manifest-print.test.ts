// TEMPORARY (B8 M5): prints the taskBoard entries of this build's wire manifest, as formatManifest writes them, into the
// failure's message, so the gate's report carries them. Removed in the next commit.
import { describe, expect, it } from 'vitest';
import { REGISTRY } from './registry';
import { wireManifestOf } from './wire';

describe('B8 M5 manifest print', () => {
  it('prints the taskBoard entries', () => {
    const manifest = wireManifestOf(REGISTRY);
    const lines = Object.entries(manifest.entries)
      .filter(([name]) => name.startsWith('commands.taskBoard.'))
      .map(([name, entry]) => `${JSON.stringify(name)}:${JSON.stringify(entry)}`);
    expect(`M5-MANIFEST-BEGIN\n${lines.join(',\n')}\nM5-MANIFEST-END`).toBe('');
  });
});
