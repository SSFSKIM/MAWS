// Functional X2 checks are intentionally outside the single-tree suite. No retries or live profile.
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { launchMaws } from './support/launch';
import { linkOf } from './support/remote-latency-page';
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
      if (target === 'empty') return await scene.b.restart();
      {
        const { engine, project } = await scene.producer.terminal(0, 'small');
        const file = join(scene.b.userData,'mawsd','endpoint','listings.json');
        await expect.poll(() => {
          const fields = existsSync(file) && JSON.parse(readFileSync(file,'utf8'))[engine]?.record.body.fields;
          return fields?.project === project && fields.owners.includes(scene.member);
        },{ timeout: 60_000, message:'first terminal listing with correct owner' }).toBe(true);
        const revision = () => JSON.parse(readFileSync(file,'utf8'))[engine].revision;
        const before = revision();
        await scene.b.restart();
        const unchanged = revision() === before;
        const client = await launchMaws({root:input.buildRoot,userData:join(root,'a'),
          env:{...scratchHome(root,'client'),MAWS_MACHINE_NAME:'A',MAWS_DEV_ORG:scene.devOrgDir(false)}});
        try {
          await expect.poll(async () => (await linkOf(client.page,scene.b.ref))?.state,{timeout:60_000}).toBe('up');
          await client.page.evaluate(async ({engine,machine}) => {
            const heard = new Map<string,string[]>();
            window.maws.on('laneA.plane',(event,ref) => {
              if (ref === machine && event.appSessionId === engine && 'messages' in event) {
                const rows = heard.get(event.watch) ?? [];
                rows.push(JSON.stringify(event.messages));
                heard.set(event.watch,rows);
              }
            });
            const r = await window.maws.invoke('laneA.watch',{appSessionId:engine},machine);
            if (!r.ok) throw new Error('new endpoint refused authorized watch');
            Object.assign(window,{receivedAfterRestart:(marker:string)=>heard.get(r.value.watch)?.some(row=>row.includes(marker))});
          },{machine:scene.b.ref,engine});
          const request = await scene.producer.request(engine);
          await expect.poll(() => client.page.evaluate(marker =>
            (window as unknown as {receivedAfterRestart(s:string):boolean}).receivedAfterRestart(marker),request),
            {timeout:60_000,message:unchanged ? 'unchanged revision, missing fresh marker' : 'new revision, missing fresh marker'}).toBe(true);
        } finally { await client.cleanup(); }
      }
    } finally { await scene.stop(); }
  });
});

import { randomBytes } from 'node:crypto';
import { roster } from '../test/support/rw/scenarios';
import { runNative } from './support/rw/rig';
import { runTerminal } from './support/rw/terminal';

for (const [name,key] of [
  ['withheld snapshot','A/cold-small:macos/direct/quick'],
  ['interrupted Send','A/lost-reply:macos/relay/quick'],
]) test('X2: '+name, async () => {
  const cell = roster.find(c=>c.key===key)!;
  const [trial] = await runNative({cell,ordinal:0,collection:randomBytes(16).toString('hex')},{
    run:n => runTerminal(n,true),
  });
  console.log(JSON.stringify({outcome:trial.outcome,violations:trial.violations}));
  expect(trial.executor.hops).toMatchObject({bridge:'real',daemon:'real',uplink:'real',endpoint:'real'});
  expect(trial.executor.result).toBe(cell.scene.effect);
  if (name === 'withheld snapshot') expect(trial.outcome).toBe('ok');
  else expect(trial.sender.result).toBe('entered');
});

import { peerSlot, slot } from '../test/support/rw/collection';
import { runStaleApp } from './support/rw/app';
import { journeys } from './support/rw/journeys';

// Functional only. A visible tail does not establish that the client can
// leave the live launch and actually read its on-disk ancestors.
for (const key of [
  'A/older:local','A/older:macos/direct/quick',
  'B/cold-long:local','B/cold-long:macos/relay/quick',
  'B/older:local','B/older:macos/relay/quick',
]) test('RW1 history: '+key,async()=>{
  const score=slot(randomBytes(16).toString('hex'),key,0);
  const [trial]=await runNative(score,journeys);
  const {outcome,violations,executor,sender}=trial;
  console.log(JSON.stringify({outcome,violations,reads:executor.reads,repeated:executor.repeated}));
  expect(outcome).toBe('ok');
  expect(violations).toEqual([]);
  expect(executor.result).toBe('observed');
  expect(sender.result).toBe('observed');
  expect(sender.bytes).toBe(8192);
});

for (const action of ['stop','answer'] as const) for (const successor of [false,true]) {
  test('RW1 stale '+action+(successor?' with successor':' without successor'),async () => {
    const score = slot(randomBytes(16).toString('hex'),'B/'+action+':macos/direct/quick',0);
    await runNative(score,journeys,async n=>{
      const result = await runStaleApp(n,action,successor);
      console.log(JSON.stringify(result));
      expect(result.acquisitions).toBe(0);
      expect(result.deliveries).toBe(0);
      expect(result.successorHit).toBe(false);
    });
  });
}

import { checkStaleTurn } from './support/rw/stale-turn';

test('RW1 stale Stop crossing turns in the same launch', async () => {
  const score = slot(randomBytes(16).toString('hex'), 'B/stop:macos/direct/quick', 0);
  await runNative(score, journeys, checkStaleTurn);
});

import { runLocalPeer } from './support/rw/peer-local';

// Functional only. Exercise the full background and the real peer CLI;
// do not create a load verdict, hardware sidecar or collectible shard.
test('X2: local peer delivery with native background',async()=>{
  const entry=peerSlot(randomBytes(16).toString('hex'),'peer/deliver:local',0);
  const stages:string[]=[];
  const [trial]=await runLocalPeer({...entry,
    hardware(){stages.push('client');},
    async admit(actors){expect(actors).toBeUndefined();stages.push('ready');},
    endLoad(){stages.push('returned');},
  });
  expect(stages).toEqual(['client','ready','returned']);
  expect(trial.outcome).toBe('ok');
  expect(trial.violations).toEqual([]);
  expect(trial.sender.result).toBe('answered');
  expect(trial.executor.result).toBe('answered');
  expect(trial.executor.hops).toMatchObject({inbox:'real',daemon:'real',endpoint:'na',uplink:'na'});
});
