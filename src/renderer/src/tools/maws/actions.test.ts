// E1 (M3): the transcript actions behind the `maws` rows. The delivery row's two buttons go through `files.openExternal`
// and `files.reveal` with the row's session and the file's path, and answer what to show when main refused. The capsule's
// `openAsk` is in ask/store.test.ts.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { A } from '../../test-support/panel';
import { mawsTranscriptActionsOver } from './actions';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';
import { leaveRl2, overRl2 } from '../../test-support/code-disk'; // ticket 627

const PATH = '/repo/hello.txt';

describe('the delivery row’s actions', () => {
  it('Open externally: files.openExternal with the session and path; null when opened, the refusal otherwise', async () => {
    const opened = fakeClient({ 'files.openExternal': { opened: true, message: null } });
    expect(await mawsTranscriptActionsOver(opened.client).openDelivered(A, PATH)).toBeNull();
    expect(opened.invoked('files.openExternal')).toEqual([{ appSessionId: A, path: PATH }]);

    const notOpened = fakeClient({ 'files.openExternal': { opened: false, message: 'no application' } });
    expect(await mawsTranscriptActionsOver(notOpened.client).openDelivered(A, PATH)).toBe('Not opened: no application');

    const refused = fakeClient();
    const answer = mawsTranscriptActionsOver(refused.client).openDelivered(A, PATH);
    await refused.fail('files.openExternal', 'not opened outside MAWS: /repo/hello.txt');
    expect(await answer).toBe('Refused: not opened outside MAWS: /repo/hello.txt');
  });

  // Ticket 627: a terminal (lane A) session over RL2 reads its files through no lane B adapter, so neither opens a copy
  // nor reveals here: each says the declared sentence and sends nothing; a lane B session's Reveal likewise
  it('Open externally and Reveal in Finder on a terminal session over RL2: the sentence, and nothing sent', async () => {
    const TERMINAL = addressOf(OTHER_MACHINE, 'app-a' as AppSessionId);
    overRl2(TERMINAL, {}, 'A');
    const f = fakeClient({ 'files.openExternal': { opened: true, message: null }, 'files.reveal': { revealed: true, message: null }, 'remote.openCopy': { opened: true, message: null } });
    const actions = mawsTranscriptActionsOver(f.client);
    expect(await actions.openDelivered(TERMINAL, PATH)).toBe(`Refused: ${REMOTE_UNAVAILABLE['files.openExternal']}`);
    expect(await actions.revealDelivered(TERMINAL, PATH)).toBe(`Refused: ${REMOTE_UNAVAILABLE['files.reveal']}`);
    const LANE_B = addressOf(OTHER_MACHINE, 'app-b' as AppSessionId);
    overRl2(LANE_B, {}, 'B');
    expect(await actions.revealDelivered(LANE_B, PATH)).toBe(`Refused: ${REMOTE_UNAVAILABLE['files.reveal']}`);
    expect([f.invoked('files.openExternal'), f.invoked('files.reveal'), f.invoked('remote.openCopy')]).toEqual([[], [], []]);
    leaveRl2();
  });
});
