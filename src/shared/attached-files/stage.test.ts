// A chosen file checked before a byte of it is sent, and a surface's stagings one at a time with a `busy` waited out
// (the Task Board's B7, §37, Y32; the page server's J1 b).
import { describe, expect, it, vi } from 'vitest';
import type { AttachedStageResult } from './host';
import { IMAGE_MAX, VIDEO_MAX } from './kinds';
import { checkAttached, inTurn, STAGE_LET_GO, STAGE_TRIES, type StageAnswer } from './stage';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MP4 = [0, 0, 0, 0x18, ...[...'ftypisom'].map((c) => c.charCodeAt(0)), 0, 0, 2, 0];
const sized = (head: number[], size: number) => new Blob([new Uint8Array(head), new Uint8Array(Math.max(0, size - head.length))]);
const STAGED: AttachedStageResult = { ok: true, file: { id: 'a'.repeat(64), kind: 'image/png', bytes: 8 } };
const BUSY: StageAnswer = { ok: false, why: 'busy', message: 'busy' };

describe('checkAttached', () => {
  it('reads the kind from the first bytes, whatever the blob’s type says', async () => {
    expect(await checkAttached(new Blob([new Uint8Array(PNG)], { type: 'text/plain' }))).toEqual({ ok: true, kind: 'image/png' });
    expect(await checkAttached(new Blob(['a note'], { type: 'image/png' }))).toEqual({ ok: false, why: 'kind', kind: null });
    expect(await checkAttached(new Blob([]))).toEqual({ ok: false, why: 'kind', kind: null });
  });

  it('holds a picture to 16 MiB and a video to 64 MiB', async () => {
    expect(await checkAttached(sized(PNG, IMAGE_MAX))).toEqual({ ok: true, kind: 'image/png' });
    expect(await checkAttached(sized(PNG, IMAGE_MAX + 1))).toEqual({ ok: false, why: 'too-large', kind: 'image/png' });
    expect(await checkAttached(sized(MP4, IMAGE_MAX + 1))).toEqual({ ok: true, kind: 'video/mp4' });
    expect(await checkAttached(sized(MP4, VIDEO_MAX + 1))).toEqual({ ok: false, why: 'too-large', kind: 'video/mp4' });
  });
});

describe('inTurn', () => {
  it('stages one file at a time, the next only once the one before is answered', async () => {
    const answers: ((answer: StageAnswer) => void)[] = [];
    const once = vi.fn(() => new Promise<StageAnswer>((resolve) => answers.push(resolve)));
    const stage = inTurn(once);
    const first = stage(new Blob(['1']));
    const second = stage(new Blob(['2']));
    await vi.waitFor(() => expect(once).toHaveBeenCalledTimes(1));
    await new Promise((settled) => setTimeout(settled, 0));
    expect(once, 'the second waits for the first’s answer').toHaveBeenCalledTimes(1);
    answers[0]!(STAGED);
    expect(await first).toEqual(STAGED);
    await vi.waitFor(() => expect(once).toHaveBeenCalledTimes(2));
    answers[1]!({ ok: false, why: 'full', message: 'full' });
    expect(await second).toEqual({ ok: false, why: 'full', message: 'full' });
  });

  it('waits out a busy answer and sends the same file again', async () => {
    const sent: Blob[] = [];
    const replies: StageAnswer[] = [BUSY, BUSY, STAGED];
    const waits: number[] = [];
    const stage = inTurn(
      (file) => (sent.push(file), Promise.resolve(replies.shift()!)),
      (ms) => (waits.push(ms), Promise.resolve()),
    );
    const file = new Blob(['x']);
    expect(await stage(file)).toEqual(STAGED);
    expect(sent).toEqual([file, file, file]);
    expect(waits).toHaveLength(2);
  });

  it('gives up as failed after STAGE_TRIES busy answers', async () => {
    const once = vi.fn(() => Promise.resolve(BUSY));
    const stage = inTurn(once, () => Promise.resolve());
    expect(await stage(new Blob(['x']))).toEqual({ ok: false, why: 'failed', message: 'busy' });
    expect(once).toHaveBeenCalledTimes(STAGE_TRIES);
  });

  it('sends nothing of a staging no longer admitted when its turn comes, or when a busy wait ends, and hands each try its admission', async () => {
    const answers: ((answer: StageAnswer) => void)[] = [];
    const once = vi.fn<(file: Blob, admitted: () => boolean) => Promise<StageAnswer>>(() => new Promise<StageAnswer>((resolve) => answers.push(resolve)));
    const stage = inTurn(once);
    let admitted = true;
    const still = () => admitted;
    const first = stage(new Blob(['1']), () => true);
    const second = stage(new Blob(['2']), still);
    await vi.waitFor(() => expect(once).toHaveBeenCalledTimes(1));
    admitted = false; // the grant it was chosen under is gone while it waits its turn
    answers[0]!(STAGED);
    expect(await first).toEqual(STAGED);
    expect(await second).toEqual({ ok: false, why: 'failed', message: STAGE_LET_GO });
    expect(once).toHaveBeenCalledTimes(1);

    let held = true;
    const busy = vi.fn((_file: Blob, admittedNow: () => boolean) => {
      expect(admittedNow()).toBe(true);
      held = false; // gone while the busy answer is waited out
      return Promise.resolve(BUSY);
    });
    expect(await inTurn(busy, () => Promise.resolve())(new Blob(['x']), () => held)).toEqual({ ok: false, why: 'failed', message: STAGE_LET_GO });
    expect(busy).toHaveBeenCalledTimes(1);
  });
});
