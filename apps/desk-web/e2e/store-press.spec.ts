// The hosted store's press, signed in a real browser (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md,
// acceptance 4): a page runs the protocol package's own code, makes a P-256 key it cannot export, and signs a press;
// Node then verifies it with the same package, as a machine would, under a certificate for that key. The design only
// inferred that a browser's signature over the package's canonical form verifies elsewhere unchanged; this shows it,
// in Chromium and (the `store-webkit` project) in WebKit.
//
// Each run prints its press on a line that begins STORE-BROWSER-PRESS. Those lines, from a run on the gate's runner,
// are apps/org-protocol/vectors/store-browser.json, which the package's own suites verify in Node and in workerd.
import { resolve } from 'node:path';
import { canonicalize, checkPress, type Press } from 'org-protocol';
import { SIGNER_MACHINE, SIGNER_NOW, StoreSigner } from 'org-protocol/test-support';
import { build, type Rollup } from 'vite';
import { expect, test } from './fixtures';
import type { PageSigned } from './store-press.entry';

/** The page's code as one classic script that defines `StorePress`, built in memory. */
async function pageScript(): Promise<string> {
  const output = (await build({
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: { write: false, minify: false, lib: { entry: resolve(import.meta.dirname, 'store-press.entry.ts'), formats: ['iife'], name: 'StorePress', fileName: () => 'store-press.js' } },
  })) as Rollup.RollupOutput[];
  return output[0].output[0].code;
}

test('a press signed by a key the page cannot export verifies in Node, as the text the page canonicalized', async ({ page, hub, browserName }) => {
  const signer = await StoreSigner.make();
  // a line with what an engine could write differently: a key order to sort, an astral character, an escape, numbers
  const unsigned = signer.unsigned({ device: 'dev-browser', lines: [{ zeta: 1e21, key: 'line-key-0001', text: 'Done — 완료 🙂 "quoted"\n\u0007', alpha: [0.1, -0, 1e-7], nested: { b: null, a: true } }] });

  // a page of the double's origin that does not run the app: loopback, so a secure context with WebCrypto
  await page.goto(`${hub.url}/api/seed`);
  await page.addScriptTag({ content: await pageScript() });
  const signed = await page.evaluate((press) => (window as unknown as { StorePress: { sign(p: unknown): Promise<PageSigned> } }).StorePress.sign(press), unsigned);

  expect(signed.extractable).toBe(false);
  expect(signed.canonical).toBe(canonicalize(unsigned));
  const press: Press = { ...signed.press, certified: await signer.certify(signer.certificate({ key: signed.pub })) };
  const checked = await checkPress(press, { state: signer.state, machine: SIGNER_MACHINE, sites: signer.sites, now: Date.parse(SIGNER_NOW) });
  expect(checked).toMatchObject({ ok: true, device: { id: 'dev-browser' } });
  expect(await checkPress({ ...press, record: 't-0002' }, { state: signer.state, machine: SIGNER_MACHINE, sites: signer.sites, now: Date.parse(SIGNER_NOW) })).toEqual({ ok: false, refusal: 'not-proven', detail: 'bad-signature' });

  console.log(`STORE-BROWSER-PRESS ${JSON.stringify({ browser: browserName, pub: signed.pub, canonical: signed.canonical, press: signed.press })}`);
});
