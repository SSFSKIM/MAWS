// What is kept of another machine's terminal session once no window watches it (RW5; ../sessions/kept.ts): the newest rows
// of its main transcript as the last snapshot and what followed it had them, put as one snapshot, which a window that
// opens the session again merges the machine's own into (src/renderer/src/lane-a/plane-transcript.ts). Only what was
// written: nothing that says what the session does now (its presence, its streaming text, its jobs, its usage), no
// request, and no agent's status. Its body says that it is `kept`, for what takes a snapshot as the machine's word.
import type { SessionMessage } from 'desk-hub/protocol';
import type { PlaneMessage } from '@shared/ipc/schema/lane-a';

/** Rows kept, a few screens of any session: what is older pages in from the machine, as after any snapshot. */
export const KEPT_ROWS = 400;

type Fields = Record<string, unknown>;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const uuidOf = (row: unknown): unknown => (row as { uuid?: unknown } | null)?.uuid;

export class KeptView {
  private rows: unknown[] | null = null; // oldest first
  private more = false;
  private agents: unknown[] = [];
  private readonly off = new Set<unknown>(); // the rows off the live chain, by uuid
  private marks = false; // whether the machine marks them

  message(m: PlaneMessage): void {
    const { kind, body } = m as { kind: SessionMessage['kind']; body: Fields };
    if (kind === 'snapshot') {
      this.rows = list(body.rows).toReversed();
      this.more = body.more === true;
      this.agents = list(body.subagents);
      this.off.clear();
      this.marks = body.offChain !== undefined;
      for (const uuid of list(body.offChain)) this.off.add(uuid);
    } else if (kind === 'subagents') this.agents = list(body.subagents);
    else if (kind === 'row' && this.rows !== null) {
      for (const uuid of list(body.offChain)) this.off.add(uuid);
      for (const uuid of list(body.onChain)) this.off.delete(uuid);
      this.rows.push(body.row);
      if (this.rows.length <= 2 * KEPT_ROWS) return;
      this.rows = this.rows.slice(-KEPT_ROWS);
      this.more = true;
    }
  }

  /** The view as one message, in text so that nothing shares its rows; null before its first snapshot. */
  kept(): { message: string } | null {
    if (this.rows === null) return null;
    const rows = this.rows.slice(-KEPT_ROWS).reverse();
    const held = new Set(rows.map(uuidOf));
    const subagents = this.agents.map((agent) => {
      const { agentId, meta } = agent as Fields;
      return { agentId, meta };
    });
    const message = JSON.stringify({
      kind: 'snapshot',
      body: { kept: true, rows, more: this.more || rows.length < this.rows.length, subagents, streaming: [], usage: null, ...(this.marks && { offChain: [...this.off].filter((uuid) => held.has(uuid)) }) },
    });
    return { message };
  }
}
