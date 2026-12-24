import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionBodies, SessionMessage, Streaming } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import { StreamingLayer } from './layer';

const chunk = (step: number, chunkIndex: number, body: Record<string, unknown>, agentId: string | null = null): SessionBodies['chunk'] => ({
  turnId: 't1',
  agentId,
  step,
  chunkIndex,
  chunk: body as SessionBodies['chunk']['chunk'],
});
const text = (step: number, chunkIndex: number, index: number, piece: string, agentId: string | null = null) => chunk(step, chunkIndex, { kind: 'text', index, text: piece }, agentId);
const blockRow = (step: number, index: number, uuid: string): SessionBodies['block-row'] => ({ uuid, turnId: 't1', agentId: null, step, index });
const drawn = (layer: StreamingLayer, agentId: string | null = null) => layer.blocks(agentId).map((b) => [b.kind, b.text]);

describe('the streaming layer', () => {
  it('drops what a fresh snapshot cut before a block-row still streams of the block that row named, and takes none of its later chunks', () => {
    const layer = new StreamingLayer();
    layer.chunk(text(0, 0, 0, 'Settled'));
    layer.blockRow(blockRow(0, 0, 'r-settled'));
    layer.settle('r-settled');
    layer.chunk(text(0, 1, 1, 'Named'));
    layer.blockRow(blockRow(0, 1, 'r-named'));
    // The fresh snapshot was cut before both block-rows: it streams both blocks, partly.
    const blocks = [
      { index: 0, kind: 'text' as const, text: 'Sett', upTo: 0 },
      { index: 1, kind: 'text' as const, text: 'Nam', upTo: 1 },
    ];
    layer.resume([{ turnId: 't1', agentId: null, step: 0, upTo: 1, blocks }], null, (uuid) => uuid === 'r-settled' || uuid === 'r-named');
    // The settled block is not drawn beside its row; the named one stays as drawn, awaiting its row.
    expect(drawn(layer)).toEqual([['text', 'Named']]);
    expect(layer.chunk(text(0, 2, 0, 'led'))).toBe(false);
    expect(layer.chunk(text(0, 3, 1, 'd'))).toBe(false);
    expect([...layer.awaited()]).toEqual(['r-named']);
    layer.settle('r-named');
    expect(drawn(layer)).toEqual([]);
  });

  describe('a block past the producer’s bound, streaming across a reconnect', () => {
    // A tool call's long input, its lines alike but for their numbers; the producer's catch-up copy is its last 65,536
    // characters, marked `truncated`.
    const TAIL = 65_536;
    const whole = Array.from({ length: 4000 }, (_, i) => `line ${i} of a long tool input\n`).join('');
    const tailOf = (text: string, upTo: number): Streaming[] => [{ turnId: 't1', agentId: null, step: 0, upTo, blocks: [{ index: 0, kind: 'text', text: text.slice(-TAIL), upTo, truncated: true }] }];
    const streamed = (...pieces: string[]) => {
      const layer = new StreamingLayer();
      pieces.forEach((piece, at) => layer.chunk(text(0, at, 0, piece)));
      return layer;
    };

    it('splices the fresh snapshot’s tail onto the text it drew, so the block stays whole and goes on from there', () => {
      expect(whole.length).toBeGreaterThan(TAIL + 40_000);
      const layer = streamed(whole.slice(0, 50_000), whole.slice(50_000, 90_000));
      const block = layer.blocks(null)[0];
      // The gap streamed chunk 2, less than the tail holds: the tail starts inside the text drawn.
      layer.resume(tailOf(whole.slice(0, 95_000), 2), null, () => false);
      expect(layer.blocks(null)[0]).toBe(block);
      expect(layer.blocks(null)[0].text).toBe(whole.slice(0, 95_000));
      expect(layer.chunk(text(0, 2, 0, whole.slice(90_000, 95_000)))).toBe(false); // sent again: at the watermark
      layer.chunk(text(0, 3, 0, whole.slice(95_000)));
      expect(layer.blocks(null)[0].text).toBe(whole);
    });

    it('draws the tail alone when the gap streamed more than it holds, though its first characters repeat the end drawn', () => {
      // The text drawn ends with a line's end, and the tail starts with that line's end again: an overlap of chance.
      const drawnTo = whole.indexOf('line 100 ');
      const tailFrom = whole.indexOf(' of a long tool input\nline 1000 ');
      const layer = streamed(whole.slice(0, drawnTo));
      layer.resume(tailOf(whole.slice(0, tailFrom + TAIL), 1), null, () => false);
      expect(layer.blocks(null)[0].text).toBe(whole.slice(tailFrom, tailFrom + TAIL));
    });

    it('draws the tail alone when text that repeats overlaps the end drawn more than one way', () => {
      // The longest overlap joins after 65,533 characters, where the gap streamed 5,003: it would drop 5,000 of them.
      const layer = streamed('PREFIX:' + 'a'.repeat(90_000));
      const later = 'PREFIX:' + 'a'.repeat(95_000) + 'END';
      layer.resume(tailOf(later, 1), null, () => false);
      expect(layer.blocks(null)[0].text).toBe(later.slice(-TAIL));
    });
  });
});

/**
 * The parity fixture `dx4-stream.json`: a verbatim copy of doperpowers `sminos/tests/dx4-stream.json` at commit
 * `56b51fb8` (sha256 `95212196fa979990331ab7b191ef9957420e105b15411a99d7acb77775396558`), written by its
 * `dx4-stream.gen.py` and replayed there by the reference consumer (`dx4_consumer.py`), so the consumer and this layer
 * prove the same rule (the desk open-fast spec, section 9). Never edit it here: copy the new file over this one and
 * update the commit and the hash.
 *
 * Every sequence is replayed through the layer alone, the store's side from the fixture's replay keys: after each
 * message the rows it lists in `settle` land, and a resumed snapshot answers `lands` and `landing` from the step. A
 * message after the subscription's `end` is not applied (the project client closes the subscription at its end); the
 * one a planted `n` gap carries is (`n` is the project client's to check, not the layer's: it never reaches here out of
 * order). The `errors` and `inventory` keys are the consumer's, read from what reached the whole view, not the layer.
 */
type Drawn = { turnId: string; agentId: string | null; step: number; index: number; kind: string; text: string; settledBy: string | null };
type FixtureStep = { message: SessionMessage | 'resubscribe'; settle?: string[]; landing?: string | null; lands?: string[]; drawn: Record<string, Drawn[]> };
type Sequence = { name: string; agent: string | null; steps: FixtureStep[] };
const SEQUENCES = JSON.parse(readFileSync(join(import.meta.dirname, 'dx4-stream.json'), 'utf8')) as Sequence[];

/** The agents a sequence draws or streams for, `main` for the main loop. */
function agentsOf(sequence: Sequence): Set<string> {
  const agents = new Set<string>(['main']);
  for (const step of sequence.steps) {
    for (const agent of Object.keys(step.drawn)) agents.add(agent);
    if (step.message === 'resubscribe') continue;
    const body = step.message.body as { agentId?: string | null; streaming?: Streaming[] };
    if (typeof body.agentId === 'string') agents.add(body.agentId);
    for (const entry of body.streaming ?? []) if (entry.agentId !== null) agents.add(entry.agentId);
  }
  return agents;
}

function drawnOf(layer: StreamingLayer, agents: Set<string>): Record<string, Drawn[]> {
  const out: Record<string, Drawn[]> = {};
  for (const agent of agents) {
    const blocks = layer.blocks(agent === 'main' ? null : agent);
    if (blocks.length > 0) out[agent] = blocks.map(({ turnId, agentId, step, index, kind, text, settledBy }) => ({ turnId, agentId, step, index, kind, text, settledBy }));
  }
  return out;
}

describe('the streaming layer against the shared fixture (dx4-stream.json)', () => {
  for (const sequence of SEQUENCES) {
    it(`draws what the fixture expects after every message: ${sequence.name}`, () => {
      const layer = new StreamingLayer();
      const agents = agentsOf(sequence);
      let served = false;
      let ended = false;
      sequence.steps.forEach((step, at) => {
        const { message } = step;
        if (message === 'resubscribe') ended = false;
        else if (!ended) {
          switch (message.kind) {
            case 'snapshot':
              if (served) layer.resume(message.body.streaming, step.landing ?? null, (uuid) => (step.lands ?? []).includes(uuid));
              else layer.load(message.body.streaming);
              served = true;
              break;
            case 'chunk':
              layer.chunk(message.body);
              break;
            case 'block-row':
              layer.blockRow(message.body);
              break;
            case 'step-end':
              layer.stepEnd(message.body);
              break;
            case 'end':
              ended = true;
              break;
            default:
              break; // rows, the store's: their landing is the step's `settle`
          }
        }
        for (const uuid of step.settle ?? []) layer.settle(uuid);
        expect(drawnOf(layer, agents), `after message ${at} (${message === 'resubscribe' ? message : message.kind})`).toEqual(step.drawn);
      });
    });
  }
});

