// The small baseline on one Mac (README.md, "On one Mac"): each slot is its own Playwright process with its own scratch
// profiles; this stages the collection once, picks the slots and says how each ended.
//   small-run.ts DIR --rounds N --minutes M      with RW_MAWS_PIN, RW_SMINOS_ROOT and RW_SMINOS_PIN set
// Exit 0 when the rounds are done or the time is up, 1 for a harness fault, 2 when it could not start.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { admission, opened, pathOf, readRig, sidecar, slot, verifyHardware } from './collection.ts';
import { EvidenceError, requireEvidence } from './evidence.ts';
import { hardware, outputDigest, type Hardware } from './paired.ts';
import { smallHeaderSchema } from './run.ts';
import { smallRoster, smallVersion } from './scenarios.ts';
import { slotEnd, unclaimed } from './small.ts';
import { verifyPin } from './x2.ts';

// e2e/rw.slot.ts gives a slot 15 minutes; the rest is for Playwright to end it and what it started.
export const slotMinutes = 17;

type Pins = {harness:string;product:string;sminos:string};
type Work = {key:string;ordinal:number};

/** The directory's collection, made on the first call and held to the same sources, build and Mac on every later one. */
export function stage(dir:string,pins:Pins,seen:Hardware) {
  const file=join(dir,'header.json');
  if (!existsSync(file)) {
    const {out,...client}=seen;
    const collection=randomBytes(16).toString('hex');
    // One checkout holds the generator, controls and schedule; the loopback hub is its own too. There is no earlier build.
    const rigFile=JSON.stringify({fixture:pins.harness,client,targets:{},initiators:{}});
    const rig=createHash('sha1').update('blob '+rigFile.length+'\0').update(rigFile).digest('hex');
    const write=(name:string,text:string)=>writeFileSync(join(dir,name),text,{mode:0o600});
    write('rig.json',rigFile);
    write('builds.json',JSON.stringify({collection,rig,maws:pins.product,client:out,targets:{},initiators:{}}));
    write('header.json',JSON.stringify({version:smallVersion,collection,kind:'isolated',topology:'one-mac',hubSite:'loopback',
      session:'mod-standin',provider:'replay',maws:pins.product,mawsd:pins.product,sminos:pins.sminos,hub:pins.harness,
      oldMaws:pins.product,oldSminos:pins.sminos,rig,harness:pins.harness,load:'valid',baseline:null}));
  }
  const header=smallHeaderSchema.parse(JSON.parse(readFileSync(file,'utf8')));
  verifyHardware(admission(slot(header.collection,smallRoster[0].key,0),header,'isolated',pins,readRig(dir,header)),{client:seen});
  return header;
}

/** The next `rounds` rounds' unclaimed slots; the rest of a round a stopped run left is the first of them. */
export function owed(dir:string,collection:string,rounds:number) {
  const work=unclaimed(dir,collection);
  const next=[...new Set(work.map(w=>w.ordinal))].slice(0,rounds);
  return work.filter(w=>next.includes(w.ordinal));
}

export function runSlots(work:Work[],{minutes,run,say,now=()=>performance.now()}:{
  minutes:number;run:(item:Work)=>{line:string;fault:boolean;refused:boolean};say:(line:string)=>void;now?:()=>number;
}) {
  const end=now()+minutes*60_000;
  let faults=0, row=0;
  for (const [i,item] of work.entries()) {
    if (now()+slotMinutes*60_000>end) {
      say('time limit: '+(work.length-i)+' slots of this call not started');
      break;
    }
    const {line,fault,refused}=run(item);
    say(line);
    if (fault) faults++;
    row=fault ? row+1 : 0;
    if (refused) break; // so would every later one be, and none has been used up
    if (row===2) {
      say('stopped: two harness faults in a row; '+(work.length-i-1)+' slots of this call not started');
      break;
    }
  }
  return faults;
}

const root=fileURLToPath(new URL('../../..',import.meta.url));

function runSlot(dir:string,collection:string,{key,ordinal}:Work) {
  const s=slot(collection,key,ordinal);
  const log=openSync(join(dir,'logs',key.replace(/[/:]/g,'-')+'-'+ordinal+'.log'),'w',0o600);
  const start=performance.now();
  try {
    spawnSync(join(root,'node_modules/.bin/playwright'),['test','-c','e2e/rw.config.ts','-g','native slot'],{
      cwd:root,stdio:['ignore',log,log],timeout:(slotMinutes-1)*60_000,
      env:{...process.env,RW_MODE:'isolated',RW_OUTPUT:dir,RW_COLLECTION:collection,RW_KEY:key,RW_ORDINAL:String(ordinal)},
    });
  } finally { closeSync(log); }
  const {end,...rest}=slotEnd(dir,s);
  const read=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
  const seconds=(ms:number)=>(ms/1000).toFixed(1);
  const phases=rest.refused ? [] : Object.entries((read(sidecar(dir,s)) as {phases?:Record<string,number>}).phases ?? {});
  const ping=opened(dir,s) ? ', ping '+read(pathOf(dir,s))[0].probe.rtt.join(' ')+' ms' : '';
  return {...rest,line:`${key}#${ordinal} ${end}: ${seconds(performance.now()-start)} s (${
    phases.map(([name,ms])=>name.replace('Ms','')+' '+seconds(ms)).join(', ')})${ping}`};
}

function main() {
  const {positionals:[dir,...extra],values}=parseArgs({allowPositionals:true,options:{rounds:{type:'string'},minutes:{type:'string'}}});
  const rounds=Number(values.rounds), minutes=Number(values.minutes);
  requireEvidence(dir && isAbsolute(dir) && !extra.length && Number.isInteger(rounds) && rounds>0 && minutes>0,
    'small-run.ts ABSOLUTE_DIR --rounds N --minutes M');
  mkdirSync(join(dir,'logs'),{recursive:true,mode:0o700});
  const {RW_MAWS_PIN:harness='',RW_SMINOS_PIN:sminos='',RW_PRODUCT_PIN:product=harness,RW_PRODUCT_ROOT=root,RW_SMINOS_ROOT=''}=process.env;
  // As every slot checks them after its claim, when a refusal has used the slot up.
  for (const [tree,pin] of [[root,harness],[RW_PRODUCT_ROOT,product],[RW_SMINOS_ROOT,sminos]]) verifyPin(resolve(tree),pin);
  const {collection}=stage(dir,{harness,product,sminos},hardware(outputDigest(resolve(RW_PRODUCT_ROOT))));
  const work=owed(dir,collection,rounds);
  console.log(`one Mac, simulated network: ${work.length} slots to run`);
  const faults=runSlots(work,{minutes,run:item=>runSlot(dir,collection,item),say:line=>console.log(new Date().toISOString().slice(11,19)+'Z '+line)});
  console.log(`${unclaimed(dir,collection).length} of 400 slots still unclaimed, ${faults} harness faults in this call`);
  if (faults) process.exitCode=1;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    console.error(error instanceof EvidenceError ? error.message : error);
    process.exitCode=2;
  }
}
