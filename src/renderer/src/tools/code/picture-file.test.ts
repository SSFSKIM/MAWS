// Which file a message's picture is read from, and how: the daemon decides what a session may read (src/services/files);
// this is what the window asks it for, and what it never asks.
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { record } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { useSessions } from '../../stores/sessions';
import { fail, installFakeMain, ok } from '../../test-support/code';
import { readPicture } from './picture-file';

const A = at('app-a' as AppSessionId);
const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const MB = 1024 * 1024;
const file = (bytes: number, mime = 'image/png') => (_: string, input: Record<string, unknown>) =>
  ok({ content: 'QUJD', encoding: 'base64', offset: 0, length: Math.min(bytes, input.length as number), bytes, mime, truncated: (input.length as number) < bytes, hash: null, utf8: null });
const main = (answer: (name: string, input: Record<string, unknown>) => ReturnType<typeof ok>) => {
  const fake = installFakeMain(answer);
  return () => fake.callsOf('files.read');
};

afterEach(() => useSessions.setState({ records: new Map() }));

describe('the file of a message’s picture', () => {
  it('is read as a press on its link opens it, and on another machine inside the session’s folders alone', async () => {
    const reads = main(file(900));
    expect(await readPicture(A, '/work/chart.png')).toBe('data:image/png;base64,QUJD');
    expect(await readPicture(REMOTE, '/work/chart.png')).not.toBeNull();
    expect(reads()).toMatchObject([{ path: '/work/chart.png', named: true }, { path: '/work/chart.png' }]);
    expect(reads()[1]).not.toHaveProperty('named');
  });

  it('is read whole past the first part, and none past the size the window draws, of a kind it does not draw, or refused', async () => {
    const reads = main(file(3 * MB));
    expect(await readPicture(A, '/work/large.png')).not.toBeNull();
    expect(reads().at(-1)).toMatchObject({ length: 3 * MB });
    const huge = main(file(40 * MB));
    expect(await readPicture(A, '/work/huge.png')).toBeNull();
    expect(huge()).toHaveLength(1);
    main(file(900, 'image/tiff'));
    expect(await readPicture(A, '/work/scan.tiff')).toBeNull();
    main(() => fail('denied'));
    expect(await readPicture(A, '/work/chart.png')).toBeNull();
  });

  it('is not asked for in a folder macOS asks the person about, unless the session works in it', async () => {
    const reads = main(file(900));
    expect(await readPicture(A, '/Users/someone/Downloads/chart.png')).toBeNull();
    expect(await readPicture(A, '/Volumes/Disk/chart.png')).toBeNull();
    expect(reads()).toEqual([]);
    useSessions.setState({ records: new Map([[A, record(A, { directory: '/Users/someone/Downloads/site' })]]) });
    expect(await readPicture(A, '/Users/someone/Downloads/chart.png')).not.toBeNull();
    expect(reads()).toHaveLength(1);
  });
});
