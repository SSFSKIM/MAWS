// P4-AGG M3: Discover's icons (the Discover spec's Decision Log 7(b)): main fetches a directory icon through the catalog
// egress rule, caches it beside the catalog and hands the renderer data. How long a copy is kept, and that a URL off the
// icon routes is never asked, are ./index.test.ts's.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG_EGRESS, egressGet, type BaseFetch } from '@shared/net/egress';
import { iconGet } from './fetch';
import { CatalogIcons } from './icons';

const PLUGIN_ICON = 'https://api.anthropic.com/api/directory/plugin-icons/cdec906b4f0651042cc7ecc57e40bfb3a39ced821a7382e32f8223f721fbfa24/256.png';
const SERVER_SVG = 'https://storage.googleapis.com/media-assets-299d7136-cb52-d546-ee02-34bc1307c35f/mcp-directory/icons/pubmed.svg';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-agg-icons-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// The network as the guarded GET reaches it: each URL answered by `respond`, every request recorded.
function network(respond: (url: string) => Response = (url) => new Response(url.endsWith('.svg') ? SVG : PNG, { headers: { 'content-type': url.endsWith('.svg') ? 'image/svg+xml' : 'image/png' } })) {
  const asked: string[] = [];
  const base: BaseFetch = async (url) => {
    asked.push(url);
    return respond(url);
  };
  return { asked, get: iconGet({}, 'MAWS/9', egressGet(CATALOG_EGRESS, base)) };
}

const dataOf = (bytes: Uint8Array, type: string) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

describe('the catalog’s icons', () => {
  it('answers a directory icon as data, fetched once through the catalog rule and then read from the cache', async () => {
    const { asked, get } = network();
    const icons = new CatalogIcons({ dir: join(dir, 'icons'), get });
    expect(await icons.dataUrl(PLUGIN_ICON)).toBe(dataOf(PNG, 'image/png'));
    expect(await icons.dataUrl(SERVER_SVG)).toBe(dataOf(SVG, 'image/svg+xml'));
    expect(asked).toEqual([PLUGIN_ICON, SERVER_SVG]);
    // a new run reads the copies on disk and asks the network for nothing
    const again = network();
    const next = new CatalogIcons({ dir: join(dir, 'icons'), get: again.get });
    expect(await next.dataUrl(PLUGIN_ICON)).toBe(dataOf(PNG, 'image/png'));
    expect(again.asked).toEqual([]);
  });

  it('asks once for icons asked together, and refuses bytes that are not the image their type names', async () => {
    const { asked, get } = network((url) => new Response(url.includes('pubmed') ? '<html>' : PNG, { headers: { 'content-type': url.includes('pubmed') ? 'image/svg+xml' : 'image/png' } }));
    const icons = new CatalogIcons({ dir, get });
    const [a, b] = await Promise.all([icons.dataUrl(PLUGIN_ICON), icons.dataUrl(PLUGIN_ICON)]);
    expect(a).toBe(b);
    expect(asked).toEqual([PLUGIN_ICON]);
    expect(await icons.dataUrl(SERVER_SVG)).toBeNull();
  });
});
