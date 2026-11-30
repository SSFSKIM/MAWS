// The ring's constants and a person's text (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V). MAWS
// and sminos each hold the ring's text and the drop's reason once; they are held together through M2's recordings, never
// by reading the other repository's source: W1's ring is a frame the real sminos filled, which it does only on exact
// equality with its own `RING`, and W2's warning carries the reason sminos itself wrote.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { personContent, personText, SHEET_MARK, SHEET_RING, SHEET_RING_DROP, SHEET_SENTENCE } from './sheet-ring';

const QSHEET = join(__dirname, '../../../spikes/protocol-probe/fixtures/qsheet');
type Row = { seq: number; direction: string; frame: Record<string, unknown> };
const rows = (name: string): Row[] =>
  readFileSync(join(QSHEET, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Row);

describe('the ring’s constants', () => {
  it('are the composite’s sentence and the mark, U+2060, written as an escape', () => {
    expect(SHEET_MARK).toBe(String.fromCodePoint(0x2060));
    expect(SHEET_RING).toBe(`${SHEET_SENTENCE}${SHEET_MARK}`);
    expect(SHEET_SENTENCE).toBe('The human answered questions on your sheet.');
    expect(readFileSync(join(__dirname, 'sheet-ring.ts'), 'utf8')).not.toContain(SHEET_MARK); // the source spells it as an escape
  });

  it('hold to W1’s ring, a frame sminos filled: the turn its result names ran the model', () => {
    const w1 = rows('qsheet-c5-m1-w1');
    const ring = w1.find((row) => row.direction === 'out' && row.frame.type === 'user' && (row.frame.message as { content?: unknown }).content === SHEET_RING);
    expect(ring).toBeDefined();
    const result = w1.find((row) => row.direction === 'in' && row.frame.type === 'result' && (row.frame.user_message_uuids as string[] | undefined)?.includes(ring!.frame.uuid as string));
    expect(result?.frame).toMatchObject({ subtype: 'success', terminal_reason: 'completed' });
    expect(result!.frame.num_turns as number).toBeGreaterThan(0);
  });

  it('hold to W2’s drop, the reason sminos wrote', () => {
    const drops = rows('qsheet-c5-m1-w2').filter((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'informational');
    expect(drops.length).toBeGreaterThan(0);
    for (const drop of drops) expect(drop.frame.prompt_submit_outcome).toEqual({ kind: 'dropped_by_hook', prompt_kept: false, reason: SHEET_RING_DROP });
  });
});

describe('a person’s text (C2)', () => {
  it('takes every mark out of one text that holds the ring’s text, and leaves any other text as it is', () => {
    expect(personText(SHEET_RING)).toBe(SHEET_SENTENCE);
    expect(personText(`  ${SHEET_RING}\n`)).toBe(`  ${SHEET_SENTENCE}\n`);
    expect(personText(`${SHEET_MARK}a ${SHEET_RING}${SHEET_MARK} b`)).toBe(`a ${SHEET_SENTENCE} b`);
    expect(personText(SHEET_SENTENCE)).toBe(SHEET_SENTENCE);
    expect(personText(`${SHEET_SENTENCE} ${SHEET_MARK}`)).toBe(`${SHEET_SENTENCE} ${SHEET_MARK}`); // not the ring's text: kept as typed
  });

  it('reads each text block by itself and returns the content unchanged when nothing changes', () => {
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
    const twoBlocks = [{ type: 'text', text: SHEET_SENTENCE }, { type: 'text', text: SHEET_MARK }];
    expect(personContent(twoBlocks)).toBe(twoBlocks);
    expect(personContent([{ type: 'text', text: SHEET_RING }, image])).toEqual([{ type: 'text', text: SHEET_SENTENCE }, image]);
    expect(personContent(SHEET_RING)).toBe(SHEET_SENTENCE);
  });
});
