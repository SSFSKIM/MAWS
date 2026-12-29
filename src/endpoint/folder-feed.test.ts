// When the `folder` feed opens and what it tells before (RW9 F1; ./folder-feed.ts). What it carries once open, and to
// whom, is test/endpoint/folder-rows.test.ts's.
import { expect, it } from 'vitest';
import type { FolderAsker } from '@shared/ipc/schema/folder';
import { encodeBinding, idOf } from '@shared/machine/folder-statement';
import { FolderFeeds } from './folder-feed';
import type { Subscription } from './subscriptions';

const binding = { machine: 'studio-machine-ref-1', enrollment: 'word-1', folder: { path: '/Users/me/site', anchor: { dev: '1', ino: '2', birth: '3' } }, mount: '/' };
const flush = () => new Promise((resolve) => setImmediate(resolve));

function lab() {
  const said: string[] = [];
  const reads: ((asker: FolderAsker | null) => void)[] = [];
  const feeds = new FolderFeeds({ machine: () => binding.machine, folderAsker: () => new Promise((resolve) => reads.push(resolve)) });
  const sub = {
    message: { feed: 'folder', folder: encodeBinding(binding) }, channel: { member: 'me' }, ended: false, backlog: 0,
    subbed: () => said.push('subbed'), ev: () => said.push('ev'), end: (why: string) => said.push(`end ${why}`), hold: () => said.push('hold'), unhold: () => said.push('unhold'),
  } as unknown as Subscription;
  feeds.open(sub);
  const change = () => feeds.event('machine', { name: 'folder.changed', payload: { id: idOf(binding), path: '/Users/me/site/a', kind: 'created' } });
  return { said, reads, feeds, change };
}
const me = { enrollment: 'word-1', opened: [] };

it('tells nothing before it opened', async () => {
  const { said, reads, change } = lab();
  change();
  reads[0]!(me);
  await flush();
  change();
  expect(said).toEqual(['subbed', 'ev']);
});

it('opens though the owners were read again meanwhile, by the reading that counts', async () => {
  const { said, reads, feeds } = lab();
  feeds.accessChanged();
  reads[0]!(me);
  await flush();
  expect(said).toEqual(['hold']);
  reads[1]!(me);
  await flush();
  expect(said).toEqual(['hold', 'subbed', 'unhold']);
  feeds.accessChanged();
  reads[2]!(null);
  await flush();
  expect(said.slice(3)).toEqual(['hold', 'end removed']);
});
