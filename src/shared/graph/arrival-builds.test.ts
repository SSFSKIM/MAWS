// X1's `user.message.arrival` between builds a version apart (UX wave U3, UC-2; the U3a execution document, Acceptance 9,
// the child's check 7; P5 O1 M6's rule for builds a minor apart): a later build's entries of a class this build does not
// know are ignored while a class it knows is held to its schema. A key a build does not know at all is the tolerant
// reader's (src/shared/ipc/tolerant.test.ts).
import { describe, expect, it } from 'vitest';
import { readTolerant } from '../ipc/tolerant';
import { carriedOf } from '../engine/arrival';
import { SessionEventSchema } from './events';

const base = { id: 'e1', sessionId: 's1', at: '2026-11-12T10:00:00.000Z', seq: 7, agentId: null, parentToolUseId: null };
const TASK = { class: 'task', taskId: 'b-1', toolUseId: 'toolu_a', runId: 'r-1', outcome: 'failed', summary: 'Background command "build" failed with exit code 1', durationMs: null, outputFile: '/tmp/demo/b-1.output', detail: null } as const;
const message = (fields: Record<string, unknown> = {}) => ({ ...base, kind: 'user.message', messageUuid: 'm-1', content: '', isReplay: false, isSynthetic: true, origin: 'task-notification', bash: null, ...fields });

describe('user.message’s arrival, between builds', () => {
  it('a later build’s entry of a class this build does not know is accepted and ignored, beside a known one', () => {
    const later = { class: 'command', run: { command: 'rename', args: 'x' }, stdout: 'Session renamed to: x', stderr: '' };
    const read = SessionEventSchema.parse(message({ arrival: [TASK, later] }));
    expect(read.kind === 'user.message' && read.arrival).toEqual([TASK, later]);
    expect(read.kind === 'user.message' && carriedOf(read.arrival)).toEqual([TASK]);
  });

  it('an entry of a class this build knows is held to its schema, field for field', () => {
    expect(SessionEventSchema.safeParse(message({ arrival: [{ ...TASK, outcome: 'done' }] })).success).toBe(false);
    expect(SessionEventSchema.safeParse(message({ arrival: [{ class: 'schedule' }] })).success).toBe(false);
    expect(SessionEventSchema.safeParse(message({ arrival: [{ ...TASK, extra: 1 }] })).success).toBe(false);
    expect(SessionEventSchema.safeParse(message({ arrival: [{ class: 7 }] })).success).toBe(false);
    // Across the machine link, a later build's new field on a known class is dropped as any unknown key is.
    expect(readTolerant(SessionEventSchema, message({ arrival: [{ ...TASK, extra: 1 }] }))).toEqual({ ok: true, value: message({ arrival: [TASK] }), dropped: ['arrival.0.extra'] });
  });
});
