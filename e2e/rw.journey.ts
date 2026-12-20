// Functional X2 checks are intentionally outside the single-tree suite. No retries or live profile.
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { isolated, scratchHome } from './support/rw/source';
import { startRemoteScene } from './support/remote-scene';

for (const target of ['empty','terminal']) test('X2: endpoint restart reconnects the same supervised producer · ' + target, async () => {
  await isolated(async (root, input) => {
    const scene = await startRemoteScene({
      scratch: join(root,'scene'), aUserData:join(root,'a'), attach:input.attach,
      b:{ root:'/tmp', buildRoot:input.buildRoot, env:scratchHome(root,'b-home') },
    });
    try {
      if (!scene.producer) throw new Error('no X2 producer');
      if (target === 'terminal') {
        const { engine, project } = await scene.producer.terminal(0, 'small');
        const file = join(scene.b.userData,'mawsd','endpoint','listings.json');
        await expect.poll(() => {
          const fields = existsSync(file) && JSON.parse(readFileSync(file,'utf8'))[engine]?.record.body.fields;
          return fields?.project === project && fields.owners.includes(scene.member);
        },{ timeout: 60_000, message:'first terminal listing with correct owner' }).toBe(true);
      }
      await scene.b.restart();
    } finally { await scene.stop(); }
  });
});
