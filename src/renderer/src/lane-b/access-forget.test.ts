import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import type { ListedSession } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { forgetMoved } from './access-forget';

const THIRD = 'third-machine-ref-0001' as MachineRef;
const APP = 'app-moves' as AppSessionId;
const listed = (machine: MachineRef, owners: string[], session = APP, lane = 'B') => [addressOf(machine, session), { machine, session, owners, lane } as unknown as ListedSession] as const;
const KEY = addressOf(OTHER_MACHINE, APP);

describe('what this window keeps of a session no tab of it shows', () => {
  afterEach(() => useTranscriptStore.getState().drop(KEY));

  it('goes when the lists give it another owner or the other lane, or have it on another machine and not there; not while they say nothing of it, nor from under a tab', async () => {
    const attach = () => useTranscriptStore.getState().attach(KEY, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) });
    const detach = () => useTranscriptStore.getState().detach(KEY);
    const held = () => KEY in useTranscriptStore.getState().entries;
    const before = new Map([listed(OTHER_MACHINE, ['me', 'you'])]);
    await attach();
    forgetMoved(before, new Map([listed(THIRD, ['me', 'you'])]));
    expect(held()).toBe(true);
    detach();
    for (const same of [new Map([listed(OTHER_MACHINE, ['you', 'me'])]), new Map([listed(THIRD, ['me'], 'app-other' as AppSessionId)])]) forgetMoved(before, same);
    expect(held()).toBe(true);
    forgetMoved(before, new Map([listed(THIRD, ['me', 'you'])]));
    expect(held()).toBe(false);
    await attach();
    detach();
    forgetMoved(before, new Map()); // a while without it
    forgetMoved(new Map(), new Map([listed(OTHER_MACHINE, ['you'])]));
    expect(held()).toBe(false);
    await attach();
    detach();
    forgetMoved(before, new Map([listed(OTHER_MACHINE, ['me', 'you'], APP, 'A')])); // a terminal has it now
    expect(held()).toBe(false);
  });
});
