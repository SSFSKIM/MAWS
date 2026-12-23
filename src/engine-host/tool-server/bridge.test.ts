import { describe, expect, it } from 'vitest';
import type { RequestId } from '@shared/graph/ids';
import { HostBridge } from './bridge';

interface Ask {
  requestId: RequestId;
  what: string;
}
const ask = (id: string): Ask => ({ requestId: id as RequestId, what: id });

describe('the host bridge (E2 Design §7: E1 residue 3 generalised)', () => {
  it('settles a withdrawn request and every request at exit; a request already withdrawn is never sent', async () => {
    const sent: Ask[] = [];
    const bridge = new HostBridge<Ask, string>({ send: (r) => sent.push(r), answerMs: 1000 });
    const controller = new AbortController();
    const withdrawn = bridge.request(ask('r1'), controller.signal);
    const atExit = bridge.request(ask('r2'), new AbortController().signal);
    controller.abort();
    expect(await withdrawn).toEqual({ kind: 'withdrawn' });
    bridge.processExited();
    expect(await atExit).toEqual({ kind: 'ended' });
    expect(bridge.pending).toBe(0);
    const aborted = new AbortController();
    aborted.abort();
    expect(await bridge.request(ask('r3'), aborted.signal)).toEqual({ kind: 'withdrawn' });
    expect(sent.map((r) => r.requestId)).toEqual(['r1', 'r2']);
  });
});
