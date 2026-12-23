// The Task Board's acts and main's link to this Mac's daemon (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md
// Q5): an act that reaches main while no daemon is welcomed is refused `host_unavailable` on the route, so the
// supervisor never holds it for the next connection; with a daemon welcomed it goes on, and nothing else is read.
import { describe, expect, it } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import { isUnsent } from '@shared/ipc/unsent';
import { refuseActsWithoutDaemon } from './task-board-peer';

const LINE = '{"v":1,"act":"done","key":"5eed0000-0000-4000-8000-00000000c001","task":"t1","revision":2,"text":"logged in","wake":null}';
const client = { id: 'page-1' } as unknown as ClientRef;
const welcome = { major: 3, minor: 68, build: 'ours', capabilities: [] };

describe('a Task Board act and main’s link to this Mac’s daemon', () => {
  it('is refused host_unavailable while no daemon is welcomed, and goes on while one is; nothing but the act is read', async () => {
    let daemon: typeof welcome | null = welcome;
    const hook = refuseActsWithoutDaemon(() => daemon, 'This Mac');
    expect(await hook('taskBoard.act', { lines: [LINE] }, client)).toBeUndefined();
    daemon = null;
    const refused = await hook('taskBoard.act', { lines: [LINE] }, client);
    expect(refused).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(refused?.ok === false && isUnsent(refused.error), 'marked as never sent').toBe(true);
    expect(isUnsent({ code: 'host_unavailable' }), 'the supervisor’s, for a request it sent when its link closed').toBe(false);
    expect(await hook('taskBoard.board', {}, client), 'a read is the window’s to judge by its generation').toBeUndefined();
  });
});
