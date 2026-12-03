// perf-under-load M7 (board 951; the spec's Design §6): the Files store's holds by owner, and the release of a surface that
// is hidden, which lets the watch go after the grace and keeps the listing it drew until the directory is watched again.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client';
import { createFilesStore, listingKey } from './store';

const S = 'app-files' as AppSessionId;
const DIR = '/work/repo/src';
const GRACE = 5;
const graceOver = () => new Promise((resolve) => setTimeout(resolve, GRACE * 4));
const listing = (names: string[]) => ({ root: '/work/repo', path: DIR, entries: names.map((name) => ({ name, path: `${DIR}/${name}`, kind: 'file', size: 1, mtimeMs: 0, target: null })), truncated: false });

let fake: FakeClient;
let store: ReturnType<typeof createFilesStore>;
const held = () => store.getState().listings.get(listingKey(S, DIR));

beforeEach(() => {
  fake = fakeClient();
  store = createFilesStore(fake.client, { graceMs: GRACE });
});

async function watchedAndListed(owner?: string) {
  const hold = store.getState().watch(S, DIR, owner);
  store.getState().list(S, DIR);
  await fake.reply('files.watch', undefined);
  await fake.reply('files.list', listing(['a.ts']));
  return hold;
}

describe('the Files store’s holds', () => {
  it('counts each owner’s holds', async () => {
    const tree = await watchedAndListed('files');
    const tab = store.getState().watch(S, DIR, 'viewer');
    expect(store.getState().holds()).toEqual({ files: 1, viewer: 1 });
    tree.release();
    tab.release();
    expect(store.getState().holds()).toEqual({ files: 0, viewer: 0 });
  });

  it('a release that keeps unwatches after the grace and leaves the listing, re-listed when watched again', async () => {
    const hold = await watchedAndListed('files');
    hold.release(true);
    await graceOver();
    expect(fake.invoked('files.unwatch')).toEqual([{ appSessionId: S, path: DIR }]);
    expect(held()).toMatchObject({ status: 'ok' });
    store.getState().applyChanged({ kind: 'changed', appSessionId: S, path: `${DIR}/b.ts` } as never);
    expect(fake.pending('files.list'), 'not kept current').toBe(0);
    const again = store.getState().watch(S, DIR, 'files');
    expect(held(), 'drawn as it was until the listing answers').toMatchObject({ status: 'ok' });
    await fake.reply('files.watch', undefined);
    expect(fake.pending('files.list')).toBe(1);
    await fake.reply('files.list', listing(['a.ts', 'b.ts']));
    expect(held()).toMatchObject({ status: 'ok', value: { entries: [{ name: 'a.ts' }, { name: 'b.ts' }] } });
    hold.release(); // the kept hold given back plainly, its directory watched again: nothing goes
    expect(held()).toMatchObject({ status: 'ok' });
    again.release(true);
    await graceOver();
    again.release(); // and plainly, unwatched: the listing goes
    expect(held()).toBeUndefined();
  });

  it('a plain release drops the listing after the grace, as before', async () => {
    const hold = await watchedAndListed();
    hold.release();
    await graceOver();
    expect(held()).toBeUndefined();
  });

  // review round 1 (finding 2): what a hidden surface kept is its own, whichever hold goes last
  it('keeps a hidden surface’s listing when another surface’s plain release is the last, in either order', async () => {
    for (const order of ['kept first', 'plain first'] as const) {
      fake = fakeClient();
      store = createFilesStore(fake.client, { graceMs: GRACE });
      const hidden = await watchedAndListed('files');
      const other = store.getState().watch(S, DIR, 'viewer');
      if (order === 'kept first') {
        hidden.release(true);
        other.release();
      } else {
        other.release();
        hidden.release(true);
      }
      await graceOver();
      expect(held(), order).toMatchObject({ status: 'ok' });
      hidden.release();
      expect(held(), `${order}: given back plainly`).toBeUndefined();
    }
  });

  it('keeps the listing while another hidden surface still keeps it, when an older kept hold is given back', async () => {
    const first = await watchedAndListed('files');
    const second = store.getState().watch(S, DIR, 'viewer');
    first.release(true);
    second.release(true);
    await graceOver();
    first.release(); // the older one given back plainly
    expect(held(), 'the second still keeps it').toMatchObject({ status: 'ok' });
    second.release();
    expect(held()).toBeUndefined();
  });

  // perf-under-load M7, group C fix (board 951; the counted scene's C-8): a folder nobody holds, in its grace, is read by
  // nobody, so nothing lists it: not the watch answering after its holder hid, not a change heard meanwhile. The holder
  // taking it back within the grace lists it once.
  it('lists nothing for a folder in its grace, and lists it once when it is held again', async () => {
    const hold = store.getState().watch(S, DIR, 'files');
    store.getState().list(S, DIR); // asked while the watch installs
    hold.release(true); // hidden before the watch answers
    await fake.reply('files.watch', undefined);
    expect(fake.pending('files.list'), 'the watch answered after its holder hid').toBe(0);
    store.getState().applyChanged({ kind: 'changed', appSessionId: S, path: `${DIR}/b.ts` } as never);
    expect(fake.pending('files.list'), 'a change heard in the grace').toBe(0);
    const again = store.getState().watch(S, DIR, 'files'); // shown again within the grace
    expect(fake.pending('files.list'), 'listed once on return').toBe(1);
    await fake.reply('files.list', listing(['a.ts', 'b.ts']));
    expect(held()).toMatchObject({ status: 'ok', value: { entries: [{ name: 'a.ts' }, { name: 'b.ts' }] } });
    expect(fake.invoked('files.watch'), 'the same watch').toHaveLength(1);
    again.release();
    hold.release();
  });

  it('taken back within the grace with nothing missed, lists nothing', async () => {
    const hold = await watchedAndListed('files');
    hold.release(true);
    const again = store.getState().watch(S, DIR, 'files');
    expect(fake.pending('files.list')).toBe(0);
    again.release();
    hold.release();
  });
});
