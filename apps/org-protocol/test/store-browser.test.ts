// A press signed in a browser's WebCrypto verifies in Node, unchanged (acceptance 4 of
// docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md): the committed presses were signed on the gate's
// runner, in Chromium and in WebKit, each by a key its page cannot export (the browser spec that made them is in git
// history: apps/desk-web/e2e/store-press.spec.ts).
import { describe, expect, it } from 'vitest';
import { replayBrowserPresses, STORE_BROWSER } from '../vectors/index.ts';

describe('the presses real browsers signed', () => {
  it('verify under Node, and canonicalize to the text each page signed', async () => {
    expect(await replayBrowserPresses(STORE_BROWSER.presses)).toEqual([]);
  });
});
