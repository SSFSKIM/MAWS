import { test } from '@playwright/test';
import { lstatSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { phases, admission, sidecar, opened, slot, peerSlot, save, absent, loadWindow, readRig, verifyHardware } from '../test/support/rw/collection';
import { CapabilityMissing, type Native } from './support/rw/native';
import { pairedLoad, saveActorLoad, type Actors } from '../test/support/rw/actor-load';
import { pairedAdmission } from '../test/support/rw/paired';
import { runNative } from './support/rw/rig';
import { journeys } from './support/rw/journeys';
import { machine, runMachine } from './support/rw/machine';
import { runLocalPeer } from './support/rw/peer-local';
import { isPeerRpcSlot } from '../test/support/rw/peer-rpc-actor';
import { runPaired, runPairedRpc } from './support/rw/paired';
import { beside } from '../test/support/rw/leftovers';
import { beginLoad, NotQuiet } from './support/rw/route';
import { smallWitness } from '../test/support/rw/small';
import { smallVersion } from '../test/support/rw/scenarios';

test('RW1 native slot',async () => {
  test.setTimeout(900_000);
  const {RW_COLLECTION,RW_KEY,RW_ORDINAL,RW_OUTPUT,RW_MODE} = process.env;
  if (!RW_OUTPUT || !isAbsolute(RW_OUTPUT) || !lstatSync(RW_OUTPUT).isDirectory() ||
      (lstatSync(RW_OUTPUT).mode & 0o077) || !RW_ORDINAL || !/^(0|[1-9][0-9]?)$/.test(RW_ORDINAL))
    throw new Error('provide a private evidence directory and ordinal');
  const reserve = RW_KEY?.startsWith('peer/') && !RW_KEY.startsWith('peer/open:') ? peerSlot : slot;
  const reserved = reserve(RW_COLLECTION??'',RW_KEY??'',Number(RW_ORDINAL));
  if (reserved.cell.sender==='peer' && !(reserved.cell.path==='local' && RW_MODE==='isolated' ||
      RW_MODE==='paired' && isPeerRpcSlot(reserved.cell)))
    throw new Error('remote peer measurements require their own verified carrier');
  if (isPeerRpcSlot(reserved.cell)) test.setTimeout(1_500_000); // post-timeout host settlement is outside the X1 clock
  if (opened(RW_OUTPUT,reserved)) throw new Error('attempt already recorded');
  if (RW_MODE!=='paired' && RW_MODE!=='isolated') throw new Error('explicit RW_MODE required');
  const metadata = sidecar(RW_OUTPUT,reserved);
  if (existsSync(metadata) || existsSync(metadata+'.target')) throw new Error('invalidated batch or previous claim');
  const header = JSON.parse(readFileSync(join(RW_OUTPUT,'header.json'),'utf8'));
  const fixture = RW_MODE==='paired' ? pairedAdmission(process.env.RW_PAIRED_MANIFEST) : undefined;
  const pins = fixture ? {...fixture.manifest.pair,oldMaws:fixture.manifest.old?.pin} : {
    harness:process.env.RW_MAWS_PIN!,product:process.env.RW_PRODUCT_PIN ?? process.env.RW_MAWS_PIN!,
    sminos:process.env.RW_SMINOS_PIN!,oldMaws:process.env.RW_OLD_PIN,
  };
  const claim = admission(reserved,header,RW_MODE,pins,readRig(RW_OUTPUT,header));
  const facts:Parameters<NonNullable<Native['diagnostics']>>[0][] = [];
  let peers:ReturnType<typeof pairedLoad>|undefined;
  const watch = loadWindow(()=>beginLoad(peers));
  const timing = phases();
  let verified = false;
  const small = header.version===smallVersion ? smallWitness(RW_OUTPUT,reserved,beside()) : undefined;
  const entry = {
    ...reserved,timing,diagnostics:(d:typeof facts[number])=>{facts.push(d);},
    hardware(observed:unknown) {
      verifyHardware(claim,observed);
      verified=true;
    },
    async admit(actors?:Actors) {
      if (!verified) throw new Error('missing preflight hardware evidence');
      if (fixture) {
        if (!actors) throw new Error('missing paired observers');
        peers=pairedLoad(reserved,watch.id,actors);
      }
      await watch.admit().catch(error=>{
        if (error instanceof NotQuiet) small?.unquiet();
        throw error;
      });
    },
    endLoad(){ watch.endLoad(); peers?.end(); },
    ...small?.slot,
  };
  const lifecycle = entry.cell.protocol==='machine' && entry.cell.scene.id!=='machine/upload';
  writeFileSync(metadata,JSON.stringify({claim,valid:false,...small?.facts()}),{flag:'wx',mode:0o600});
  let completed = false;
  try {
    try {
      const attempts = await (entry.cell.sender==='peer' ?
        (fixture ? runPairedRpc(entry,fixture) : runLocalPeer(entry)) : fixture ? runPaired(entry,lifecycle ? {...journeys,run:machine} : journeys,fixture) :
        lifecycle ? runMachine(entry) : runNative(entry,journeys));
      if (!small) save(RW_OUTPUT,reserved,attempts);
    } catch (error) {
      if (small?.failed()) small.unclean(); // the attempt is on disk as a failure; its load window decides below
      else {
        if (!(error instanceof CapabilityMissing)) throw error;
        if (header.baseline!==null) throw new Error('candidate must exercise the native capability',{cause:error});
        // A capability probe need not release an action or produce an end mark.
        entry.endLoad();
        absent(RW_OUTPUT,reserved);
      }
    }
    const {load,window} = watch.finish();
    if (peers) saveActorLoad(metadata,await peers.record(window));
    if (!load.valid) throw new Error('discard matched batch: invalid load');
    completed=true;
  } finally {
    const observed=watch.close();
    writeFileSync(metadata,JSON.stringify({claim,facts,...observed,valid:completed,...small?.facts(),...(entry.cell.sender==='mac' && {phases:timing.finish()})}),{mode:0o600});
  }
});
