// A press signed in a browser's WebCrypto verifies in Node, unchanged (acceptance 4 of
// docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md): the committed presses were signed on the gate's
// runner by apps/desk-web/e2e/store-press.spec.ts, in Chromium and in WebKit, each by a key its page cannot export.
// test/store-workerd.test.ts replays the same presses in workerd.
import { describe, expect, it } from 'vitest';
import { replayBrowserPresses, STORE_BROWSER } from '../vectors/index.ts';

describe('the presses real browsers signed', () => {
  it('are of Chromium and of WebKit', () => {
    const browsers = new Set(STORE_BROWSER.presses.map((made) => made.browser));
    expect([...browsers].sort()).toEqual(['chromium', 'webkit']);
  });

  it('verify under Node, and canonicalize to the text each page signed', async () => {
    expect(await replayBrowserPresses(STORE_BROWSER.presses)).toEqual([]);
  });

  it('fail the replay once a signed field is changed', async () => {
    const [first] = STORE_BROWSER.presses;
    const changed = { ...first, press: { ...first.press, record: 't-0002' } };
    expect(await replayBrowserPresses([changed])).toEqual([`press 0 (${first.browser}): this runtime's canonical text is not the page's`, `press 0 (${first.browser}): the signature does not verify`]);
  });
});
