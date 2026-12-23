// The pictures of a pull request's text, fetched for the page by the network door's rule for them (`PULL_PICTURES_EGRESS`,
// src/shared/net/egress.ts): GitHub's own picture routes, no login, no redirect that leaves them, a bound on size and
// type. Anything else is null, and the page draws its place with a link.
import { admitted, EgressError, egressGet, fixtureFetch, PULL_PICTURES_EGRESS, type BaseFetch } from '@shared/net/egress';

const KEPT = 40;
const KEPT_BYTES = 40 * 1024 * 1024;
const AT_ONCE = 3; // each is held whole while it comes

export class PullPictures {
  private readonly get;
  private readonly held = new Map<string, Promise<string | null>>();
  private bytes = 0;
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(env: Record<string, string | undefined>, base?: BaseFetch) {
    // under MAWS_E2E=1 the network is never reached
    this.get = egressGet(PULL_PICTURES_EGRESS, base ?? (env.MAWS_E2E === '1' ? fixtureFetch(env.MAWS_PULLS_PICTURES || null) : undefined));
  }

  dataUrl(url: string): Promise<string | null> {
    if (admitted(PULL_PICTURES_EGRESS, url) === null) return Promise.resolve(null);
    const kept = this.held.get(url);
    if (kept !== undefined) return kept;
    const next = this.fetch(url);
    if (this.held.size >= KEPT || this.bytes > KEPT_BYTES) {
      this.held.clear();
      this.bytes = 0;
    }
    this.held.set(url, next);
    return next;
  }

  private async fetch(url: string): Promise<string | null> {
    while (this.running >= AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running += 1;
    try {
      const answer = await this.get(url);
      if (answer.bytes === null) return null; // a private picture answers 404 to a request with no login
      this.bytes += answer.bytes.length;
      return `data:${answer.contentType};base64,${Buffer.from(answer.bytes).toString('base64')}`;
    } catch (error) {
      if (!(error instanceof EgressError)) throw error;
      if (error.failure === 'network' || error.failure === 'timeout') this.held.delete(url); // the next look asks again
      return null;
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }
}
