// What the site says of itself (worker/site-info.ts): the hub it is backed by and its frame host, as deployed. M3 checks
// a pairing code's hub against `hub` (the composite's D10) and M7 frames at `frames`.
import { SITE_INFO_PATH, type SiteInfo } from '../worker/site-info';

/** An origin and nothing more: `https://host[:port]` as the URL parser writes it back. */
const isOrigin = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
};

/** Reads `/site.json`; throws for any answer that is not exactly a `SiteInfo` of two origins. */
export async function readSiteInfo(fetcher: (input: RequestInfo | URL) => Promise<Response> = fetch): Promise<SiteInfo> {
  const response = await fetcher(SITE_INFO_PATH);
  if (!response.ok) throw new Error(`${SITE_INFO_PATH}: ${response.status}`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`${SITE_INFO_PATH}: not JSON`);
  }
  const info = body as Partial<SiteInfo> | null;
  const exact = info !== null && typeof info === 'object' && Object.keys(info).sort().join(',') === 'frames,hub,v';
  if (!exact || info.v !== 1 || !isOrigin(info.hub) || !isOrigin(info.frames)) throw new Error(`${SITE_INFO_PATH}: not a SiteInfo`);
  return { v: 1, hub: info.hub, frames: info.frames };
}
