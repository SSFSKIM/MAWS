// C7: the send cap as the architect ruled it (C7 execution document, Decision Log "architect's ruling, 2026-09-29, on
// the send cap"): text 1 MiB, each image 5 MiB decoded, each document 32 MiB decoded, the whole content 48 MiB of JSON.
import { describe, expect, it } from 'vitest';
import { SendContentSchema, sendContentRefusal } from './session-state-store';

const MiB = 1024 * 1024;
// unpadded base64 of at least `bytes` decoded bytes (exactly `bytes` when it is a multiple of three)
const base64Of = (bytes: number) => 'A'.repeat(Math.ceil(bytes / 3) * 4);
const image = (bytes: number) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64Of(bytes) } });
const pdf = (bytes: number) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64Of(bytes) } });

describe('send content is bounded per text, image, document and whole message', () => {
  it('refuses text over 1 MiB, as a string or across text blocks, and names the text bound', () => {
    expect(SendContentSchema.safeParse('x'.repeat(MiB)).success).toBe(true);
    expect(SendContentSchema.safeParse('x'.repeat(MiB + 1)).success).toBe(false);
    expect(sendContentRefusal([{ type: 'text', text: 'x'.repeat(MiB / 2) }, { type: 'text', text: 'x'.repeat(MiB / 2 + 1) }])).toMatchObject({ bound: 'text' });
  });

  it('bounds each image at 5 MiB decoded, not by its base64 length', () => {
    expect(sendContentRefusal([image(5 * MiB - 2), { type: 'text', text: 'look' }])).toBeNull(); // ~6.7 MiB of base64
    expect(sendContentRefusal([image(5 * MiB + 3)])).toMatchObject({ bound: 'image' });
  });

  it('bounds the whole content at 48 MiB of JSON', () => {
    const document = pdf(30 * MiB); // within a document's own bound
    expect(sendContentRefusal([document, document])).toMatchObject({ bound: 'content' });
  });
});
