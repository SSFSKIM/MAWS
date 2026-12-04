// The browser-made presses replayed (store-browser.json): each is in a press's shape, its signature verifies under the
// key the page made, and the canonical text this runtime writes for it is the text the page signed. The package's
// suites run it under Node and again in workerd, which is what shows a browser's signature verifying unchanged in both.
import { canonicalize } from '../src/canonical.ts';
import { keyId, verifyInput } from '../src/keys.ts';
import { isPress, pressSigningInput, type Press } from '../src/store-press.ts';

/** One press as a page signed it: the browser, the public point of the key it made, and the text it canonicalized. */
export type BrowserPress = { browser: string; pub: string; canonical: string; press: Press };

/** What fails of `presses`, one line a failure; empty when every press verifies. */
export async function replayBrowserPresses(presses: readonly BrowserPress[]): Promise<string[]> {
  const failures: string[] = [];
  for (const [i, made] of presses.entries()) {
    const where = `press ${i} (${made.browser})`;
    if (!isPress(made.press)) {
      failures.push(`${where}: not in a press's shape`);
      continue;
    }
    const body: Record<string, unknown> = { ...made.press };
    delete body.sig;
    delete body.certified;
    if (canonicalize(body) !== made.canonical) failures.push(`${where}: this runtime's canonical text is not the page's`);
    if ((await keyId(made.pub)) !== made.press.sig.kid) failures.push(`${where}: the signature names another key`);
    if (!(await verifyInput(pressSigningInput(made.press), made.press.sig, made.pub))) failures.push(`${where}: the signature does not verify`);
  }
  return failures;
}
