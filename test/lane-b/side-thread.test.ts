// RW10 G10: what main sends for a side thread on another machine (src/main/lane-b/remote-side.ts) is what that machine's
// offer takes; the input as a window gives it, which names this Mac's files, is not.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput } from '@shared/ipc/schema';
import { OFFERS } from '../../src/endpoint/offers';
import { threadForThere } from '../../src/main/lane-b/remote-side';
import { tempDir } from '../support/index-fixture';

it('carries the pictures and no path, as the offer asks', async () => {
  const crops = tempDir('maws-side-thread-');
  try {
    const path = join(crops.path, 'crop.png');
    writeFileSync(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const screenshot = { path, width: 2, height: 2 };
    const comment = { anchor: { kind: 'browser-element' as const, locator: '#save', label: 'button “Save”', screenshot }, text: 'Here', screenshot };
    const input: CommandInput<'side.thread.open'> = { appSessionId: 'app-1' as AppSessionId, from: { kind: 'comment', ...comment, more: [comment] } };
    const accepts = OFFERS.commands['side.thread.open']!.accepts!;
    const there = await threadForThere(input, crops.path);
    expect([accepts(input), there.ok && accepts(there.input)]).toEqual([false, true]);
  } finally {
    crops.dispose();
  }
});
