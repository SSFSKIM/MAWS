// Opt-in X2 functional check of a delivery between two sessions on this Mac, beside the app with its ten tabs and twenty
// sessions. The peer CLI and the daemon are real. No load verdict and no measurement.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { peerSlot } from '../test/support/rw/collection';
import { runLocalPeer } from './support/rw/peer-local';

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
