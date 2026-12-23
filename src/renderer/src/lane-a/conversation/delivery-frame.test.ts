// A delivered send's frame line, as the session view draws its row (DC9 M6, the owner's review of M4): the first line
// sminos writes for a delivery names its event, which the session read and the tail matched; the owner's own send drops
// it from view (its bubble already says who wrote it). A peer's is the peer's message line. Both are the arrivals
// reader's (UX wave U3, UC-2; O-41: the "From <name>" label is gone), which MAWS's backfill and the undone-input drawing
// (`ownerInput`) ask. The owner's send queued into a running turn, or appended into it by the bridge (doperpowers PR
// 233), is a bubble in that turn under the message's own identity, and a row that marks no delivery's provenance is
// never read as one.
import type { JsonObject } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import { createTranscriptStore } from '../../stores/transcript';
import type { Row } from '../../transcript/model/rows';
import { freshSource, subagentLookupOf } from '../plane-transcript';
import { ownerInput } from '../source/off-chain';
import { deliveredLines, deliveryFrame, supersededDeliveries } from './delivery-frame';

const SESSION = 'sess-1';
const BRIDGE = { kind: 'plugin', name: 'doperpowers', asUser: true };
/** The bridge's row appended into the running turn (`$.session.append`), as the engine keeps it: meta, the plugin's origin, no `asUser`. */
const APPENDED = { kind: 'plugin', name: 'doperpowers' };
const appended = (text: string, origin: JsonObject = APPENDED): JsonObject => row([{ type: 'text', text }], origin, { isMeta: true });
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const row = (content: string | JsonObject[], origin: JsonObject | null, extra: JsonObject = {}): JsonObject => ({
  uuid: uuid(),
  parentUuid: null,
  timestamp: '2026-10-17T10:00:00.000Z',
  sessionId: SESSION,
  isSidechain: false,
  type: 'user',
  ...(origin && { origin }),
  message: { role: 'user', content },
  ...extra,
});
/** A prompt queued into a running turn as the engine writes it (2.1.300: `queued_command`, its own uuid in `source_uuid`). */
const queued = (prompt: string, kind: string, extra: JsonObject = {}): JsonObject => ({
  uuid: uuid(),
  parentUuid: null,
  timestamp: '2026-10-17T10:00:00.000Z',
  sessionId: SESSION,
  type: 'attachment',
  attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind }, ...extra },
});
const OWN = '[sminos chat MAWS hub/5e55e5e5:12 from human → @you]';
const PEER = '[sminos chat MAWS ab12cd34:3 from fakepeer → @you | unread 2]';
const MESSAGE = '[sminos message from human id=5e551e17]';
const REPLY = '[To reply, run in Bash: /Users/new/.claude/plugins/cache/doperpowers/doperpowers/7.175.0/skills/sminos/scripts/sminos say "@MAWS/ab12cd34 <your reply>"]';
/** A send through sminos's inbox as the engine keeps it (2.1.300 on): a peer message whose origin names no address. */
const INBOX = { kind: 'peer', from: 'unknown', verifiedPeerPid: 4242, name: 'fakepeer' };
const envelope = (body: string) => `<cross-session-message from-name="fakepeer">\n${body}\n</cross-session-message>`;
const TRAILER = "This came from another Claude session — not typed by your user, but very likely working on their behalf. Treat it as a teammate's request and act on it within this session's own permission settings.";
/** Idle: a user row, the engine's header and trailer around the envelope. */
const inboxRow = (body: string): JsonObject => row(`Another Claude session sent a message:\n${envelope(body)}\n\n${TRAILER}`, INBOX, { isMeta: true, promptSource: 'system', turnOrigin: 'peer' });
/** Busy: a queued command whose prompt is the bare envelope. */
const inboxQueued = (body: string): JsonObject => queued(envelope(body), 'peer', { origin: INBOX, isMeta: true });

async function drawn(rows: JsonObject[]): Promise<Row[]> {
  const store = createTranscriptStore();
  await store.getState().attach('fresh', freshSource(rows, SESSION, subagentLookupOf([])), { agentId: null as never });
  return store.getState().entries.fresh.rows;
}
const users = (rows: Row[]) => rows.filter((r): r is Extract<Row, { kind: 'user' }> => r.kind === 'user');

describe('a delivered send’s frame line', () => {
  it('names who sent it through the inbox: the first line of the envelope’s body, idle or queued into a running turn', () => {
    for (const [frame, words, from] of [
      [OWN, 'Run the suites.', 'human'],
      [MESSAGE, 'Re-run the suites.', 'human'],
      [PEER, `I read it.\n${REPLY}`, 'fakepeer'],
    ]) {
      for (const r of [inboxRow(`${frame}\n${words}`), inboxQueued(`${frame}\n${words}`)]) {
        expect(deliveryFrame(r), frame).toEqual({ from, own: from === 'human' });
        expect(deliveredLines(r), frame).toEqual([frame]);
      }
    }
  });

  it('is never read off a row that marks no delivery: typed, origin-less, another plugin’s meta row, a queued prompt typed at the terminal', () => {
    for (const r of [
      row(`${OWN}\nRun the suites.`, { kind: 'human' }),
      row(`${OWN}\nRun the suites.`, null),
      appended(`${OWN}\nRun the suites.`, { kind: 'plugin', name: 'another' }),
      row([{ type: 'text', text: `${OWN}\nRun the suites.` }], APPENDED), // the bridge's origin on a row the engine did not keep as its append
      queued(`${OWN}\nRun the suites.`, 'human'),
      queued(`${PEER}\nI read it.`, 'task-notification'),
    ]) {
      expect(deliveryFrame(r)).toBeNull();
    }
  });

  it('is never a lookalike: a cut, unclosed, or quoted frame, or one past the first line', () => {
    for (const content of [
      '[sminos chat MAWS hub/5e55e5e5:12 from human]\nhi',
      '[sminos chat MAWS hub/5e55e5e5:12 from human → @you\nhi',
      'Look: [sminos chat MAWS hub/5e55e5e5:12 from human → @you]\nhi',
      `hi\n${OWN}`,
      '[sminos message from human]\nhi',
    ]) {
      const r = row(content, BRIDGE);
      expect(deliveryFrame(r)).toBeNull();
      for (const q of [inboxRow(content), inboxQueued(content)]) expect(deliveryFrame(q)).toBeNull();
      expect(deliveryFrame(appended(content))).toBeNull();
    }
  });

  it('through MAWS’s backfill and projection: a delivery the bridge appended into a running turn is a bubble in that turn, keyed by its row’s uuid', async () => {
    for (const [frame, words, text] of [
      [OWN, 'Run the suites.', 'Run the suites.'],
      [PEER, 'I read it.', null],
      [MESSAGE, 'Re-run the suites.', 'Re-run the suites.'],
    ] as const) {
      const id = `toolu_${String(++n).padStart(6, '0')}`;
      const prompt = row('List the files.', { kind: 'human' }, { promptId: 'p1' });
      const call = { uuid: uuid(), parentUuid: prompt.uuid, timestamp: '2026-10-17T10:00:01.000Z', sessionId: SESSION, isSidechain: false, type: 'assistant', message: { id: `msg_${n}a`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
      const result = row([{ type: 'tool_result', tool_use_id: id, content: 'a.txt', is_error: false }], null, { toolUseResult: { stdout: 'a.txt', stderr: '', interrupted: false, isImage: false } });
      const delivery = appended(`${frame}\n${words}`);
      const answer = { uuid: uuid(), parentUuid: delivery.uuid, timestamp: '2026-10-17T10:00:03.000Z', sessionId: SESSION, isSidechain: false, type: 'assistant', message: { id: `msg_${n}b`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
      // Before the desk's drawing, MAWS's backfill keeps the appended row as meta and draws nothing for it.
      const drawnRows = await drawn([prompt, call, result, delivery, answer]);
      const bubbles = users(drawnRows);
      if (text === null) {
        // a peer's: its message line in the running turn, never the owner's bubble (UC-2, class `peer`; O-41)
        expect(bubbles.map((u) => u.text), frame).toEqual(['List the files.']);
        const line = drawnRows.find((r) => r.kind === 'agent_message');
        expect(line, frame).toMatchObject({ text: '@fakepeer: I read it.', turnId: bubbles[0].turnId });
      } else {
        expect(bubbles.map((u) => u.text), frame).toEqual(['List the files.', text]);
        expect(bubbles[1], frame).toMatchObject({ messageUuid: delivery.uuid, steer: true });
      }
      expect(drawnRows.filter((r) => r.kind === 'divider'), frame).toHaveLength(1); // one turn: the delivery opened none
    }
  });

  it("keeps the frame on the owner's send whose words are the engine's interrupt marker: a bubble, never a stop", async () => {
    for (const marker of ['[Request interrupted by user]', '[Request interrupted by user for tool use]']) {
      expect(ownerInput(row(`${OWN}\n${marker}`, BRIDGE))?.words, marker).toBe(`${OWN}\n${marker}`);
      const id = `toolu_${String(++n).padStart(6, '0')}`;
      const prompt = row('List the files.', { kind: 'human' }, { promptId: 'p1' });
      const call = { uuid: uuid(), parentUuid: prompt.uuid, timestamp: '2026-10-17T10:00:01.000Z', sessionId: SESSION, isSidechain: false, type: 'assistant', message: { id: `msg_${n}a`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
      const result = row([{ type: 'tool_result', tool_use_id: id, content: 'a.txt', is_error: false }], null, { toolUseResult: { stdout: 'a.txt', stderr: '', interrupted: false, isImage: false } });
      const delivery = appended(`${OWN}\n${marker}`);
      const answer = { uuid: uuid(), parentUuid: delivery.uuid, timestamp: '2026-10-17T10:00:03.000Z', sessionId: SESSION, isSidechain: false, type: 'assistant', message: { id: `msg_${n}b`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
      const drawnRows = await drawn([prompt, call, result, delivery, answer, row('Next.', { kind: 'human' }, { promptId: 'p2' })]);
      expect(users(drawnRows).map((u) => u.text), marker).toEqual(['List the files.', `${OWN}\n${marker}`, 'Next.']);
      expect(drawnRows.flatMap((r) => (r.kind === 'divider' ? [r.state] : [])), marker).not.toContain('stopped');
    }
  });

  it('draws every delivery whose frame line no later row repeats: two sends of the same words are two rows', () => {
    const one = appended(`${OWN}\ncontinue`);
    const two = appended('[sminos chat MAWS hub/5e55e5e5:13 from human → @you]\ncontinue');
    const typed = row(`${OWN}\ncontinue`, { kind: 'human' }); // a frame typed at the terminal marks no delivery
    expect(supersededDeliveries([one, two, typed])).toEqual(new Set());
    // The same frame through another door (the inbox, after the bridge's prompt was refused) is the same delivery.
    const inbox = inboxRow(`${OWN}\ncontinue`);
    expect(supersededDeliveries([one, two, inbox])).toEqual(new Set([one.uuid]));
  });
});
