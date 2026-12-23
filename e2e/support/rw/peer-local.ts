import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { slot } from '../../../test/support/rw/collection';
import { requireEvidence } from '../../../test/support/rw/evidence';
import type { Trial } from '../../../test/support/rw/observation';
import { localTrial } from '../../../test/support/rw/peer-local';
import { control, verifyPin } from '../../../test/support/rw/x2';
import { journeys, warm } from './journeys';
import { runNative, type Slot } from './rig';
import { scratchHome } from './source';

// Reuse only the unmeasured setup of the local machine scene: ten tabs and
// twenty sessions, with neither a remote account nor a reserved subject.
// Its timer never starts. Only the peer process can submit this trial.
export async function runLocalPeer(entry:Slot) {
  const {admit,endLoad,hardware}=entry;
  requireEvidence(admit && endLoad && hardware && entry.cell.sender==='peer' && entry.cell.path==='local',
    'expected an admitted local peer slot');
  const background=slot(randomBytes(16).toString('hex'),'machine/restart:local',entry.ordinal);
  const trials:Trial[]=[];
  await runNative({...background,hardware},journeys,async n=>{
    await warm(n);
    const root=process.env.RW_SMINOS_ROOT;
    const pin=process.env.RW_SMINOS_PIN;
    requireEvidence(root && pin,'missing peer producer');
    verifyPin(root,pin);
    const home=scratchHome(n.scratch,'local-peer');
    const child=spawn('python3',['-B',join(root,'sminos/tests/rw2/peer_local.py')],{
      cwd:home.HOME,env:{...home,TMPDIR:home.HOME,PATH:process.env.PATH,PYTHONNOUSERSITE:'1'},
    });
    const pipe=control(child);
    trials.push(await localTrial(entry,{...pipe,admit,endLoad}));
  });
  return trials;
}
