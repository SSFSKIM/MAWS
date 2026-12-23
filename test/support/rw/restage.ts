// Operator commands, from the pinned harness checkout (paired.md, "A fresh profile for every slot"):
//   restage.ts snapshot client|target MANIFEST [replace]   on each actor, once after enrollment
//   restage.ts restage CLIENT_MANIFEST [lost]              on the client, before every slot, for both actors
// The target's half runs in its fixed helper, over the runner's own SSH channel. Output is counts and fixed reasons.
import { spawn } from 'node:child_process';
import { excludeFromBackup } from '../../../src/shared/fs/backup-exclusion.ts';
import { approvedSsh } from './paired.ts';
import { reason, restageBoth, snapshot, StagingError } from './staging.ts';
import { control } from './x2.ts';

async function main([verb,first,second,third,...extra]:string[]) {
  if (verb === 'snapshot' && (first === 'client' || first === 'target') && second && (!third || third === 'replace') && !extra.length) {
    const master = snapshot(second,first,process.cwd(),third === 'replace');
    // It holds the fixture's keys. On a Mac that will not set the mark now, say so rather than leave it unsaid.
    const backup = process.platform !== 'darwin' || await excludeFromBackup(master).catch(() => false);
    return {snapshot:first,...(!backup && {warning:'could not exclude the master from Time Machine'})};
  }
  if (verb === 'restage' && first && (!second || second === 'lost') && !third) return restageBoth(first,process.cwd(),(m,config) => {
    const channel = control(spawn('/usr/bin/ssh',approvedSsh(m.alias,config),{env:{PATH:'/usr/bin:/bin'}}));
    return {ask:(op,params) => channel.ask(op,params),close:channel.close};
  },second === 'lost');
  throw new StagingError('snapshot client|target MANIFEST [replace] | restage CLIENT_MANIFEST [lost]');
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(reason(error));
  process.exitCode = 1;
});
