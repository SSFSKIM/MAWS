// A Worker for the hosted store's proofs in workerd (test/store-workerd.test.ts): it replays the presses real browsers
// signed, checks the largest list a machine may send, and holds one SQLite-backed object that stores a row of a given
// size, which is how the store's bounds are measured against the runtime the hub runs on.
import { isStoreList } from '../../src/store-sync.ts';
import { replayBrowserPresses, STORE_BROWSER } from '../../vectors/index.ts';

type Sql = { exec(query: string, ...bindings: unknown[]): { one(): Record<string, unknown> } };
type ObjectStub = { fetch(request: Request): Promise<Response> };
type Env = { PROBE: { idFromName(name: string): unknown; get(id: unknown): ObjectStub } };

/** One table of one row, whose text the caller sizes. */
export class Probe {
  private readonly sql: Sql;

  constructor(state: { storage: { sql: Sql } }) {
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
  }

  fetch(request: Request): Response {
    const bytes = Number(new URL(request.url).searchParams.get('bytes'));
    try {
      const text = 'x'.repeat(bytes);
      this.sql.exec('INSERT OR REPLACE INTO rows (id, body) VALUES (1, ?)', text);
      return Response.json({ stored: this.sql.exec('SELECT body FROM rows WHERE id = 1').one().body === text });
    } catch (error) {
      return Response.json({ stored: false, error: String(error) });
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/row') return env.PROBE.get(env.PROBE.idFromName('probe')).fetch(request);
    if (pathname === '/browser') return Response.json({ presses: STORE_BROWSER.presses.length, failures: await replayBrowserPresses(STORE_BROWSER.presses) });
    if (pathname === '/list') {
      const text = await request.text();
      return Response.json({ bytes: new TextEncoder().encode(text).length, taken: isStoreList(JSON.parse(text)) });
    }
    return new Response('not found', { status: 404 });
  },
};
