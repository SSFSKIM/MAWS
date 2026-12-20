import { test } from '@playwright/test';
import { lstatSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { phases, admission, sidecar, opened, slot, save, absent } from '../test/support/rw/collection';
import { CapabilityMissing, type Native } from './support/rw/native';
import { readManifest } from '../test/support/rw/paired';
import { runNative } from './support/rw/rig';
import { journeys } from './support/rw/journeys';
import { machine, runMachine } from './support/rw/machine';
import { runPaired } from './support/rw/paired';
import { beginLoad } from './support/rw/route';

test('RW1 native slot',async () => {
  test.setTimeout(900_000);
  const {RW_COLLECTION,RW_KEY,RW_ORDINAL,RW_OUTPUT,RW_MODE} = process.env;
  if (!RW_OUTPUT || !isAbsolute(RW_OUTPUT) || !lstatSync(RW_OUTPUT).isDirectory() ||
      (lstatSync(RW_OUTPUT).mode & 0o077) || !RW_ORDINAL || !/^(0|[1-9][0-9]?)$/.test(RW_ORDINAL))
    throw new Error('provide a private evidence directory and ordinal');
  const reserved = slot(RW_COLLECTION??'',RW_KEY??'',Number(RW_ORDINAL));
  if (opened(RW_OUTPUT,reserved)) throw new Error('attempt already recorded');
  if (RW_MODE!=='paired' && RW_MODE!=='isolated') throw new Error('explicit RW_MODE required');
  const metadata = sidecar(RW_OUTPUT,reserved);
  if (existsSync(metadata)) throw new Error('invalidated batch or previous claim');
  const header = JSON.parse(readFileSync(join(RW_OUTPUT,'header.json'),'utf8'));
  const pins = RW_MODE==='paired' ? readManifest(process.env.RW_PAIRED_MANIFEST ?? '','client').pair :
    {harness:process.env.RW_MAWS_PIN!,product:process.env.RW_PRODUCT_PIN ?? process.env.RW_MAWS_PIN!,sminos:process.env.RW_SMINOS_PIN!};
  const claim = admission(reserved,header,RW_MODE,pins);
  const facts:Parameters<NonNullable<Native['diagnostics']>>[0][] = [];
  const endLoad = await beginLoad();
  const timing = phases();
  const entry = {...reserved,timing, diagnostics:(d:typeof facts[number])=>{facts.push(d);}};
  const lifecycle = entry.cell.protocol==='machine' && entry.cell.scene.id!=='machine/upload';
  writeFileSync(metadata,JSON.stringify({claim,valid:false}),{flag:'wx',mode:0o600});
  try {
    const attempts = await (RW_MODE==='paired' ? runPaired(entry,lifecycle ? {...journeys,run:machine} : journeys) :
      lifecycle ? runMachine(entry) : runNative(entry,journeys));
    save(RW_OUTPUT,reserved,attempts);
  } catch (error) {
    if (!(error instanceof CapabilityMissing)) throw error;
    absent(RW_OUTPUT,reserved);
  } finally {
    const load = endLoad();
    writeFileSync(metadata,JSON.stringify({claim,facts,load,valid:load.valid,phases:timing.finish()}),{mode:0o600});
    if (!load.valid) throw new Error('discard matched batch: invalid load');
  }
});
