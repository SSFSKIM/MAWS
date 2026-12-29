// The small baseline on one Mac (README.md, "On one Mac"): each slot is its own Playwright process with its own scratch
// profiles; this stages the collection once, picks the slots and says how each ended.
//   small-run.ts DIR --rounds N --minutes M      with RW_MAWS_PIN, RW_SMINOS_ROOT and RW_SMINOS_PIN set
// Exit 0 when the rounds are done or the time is up, 1 for a harness fault, 2 when it could not start, 3 for a loaded Mac.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { QUIET_LOAD_BELOW, QUIET_READ_EVERY_MS } from '../../../e2e/support/quiet.ts';
import { admission, opened, pathOf, readRig, sidecar, slot, verifyHardware } from './collection.ts';
import { EvidenceError, requireEvidence } from './evidence.ts';
import { begin, clear, strangers } from './leftovers.ts';
import { hardware, outputDigest, type Hardware } from './paired.ts';
import { smallHeaderSchema } from './run.ts';
import { smallRoster, smallVersion } from './scenarios.ts';
import { slotEnd, unclaimed } from './small.ts';
import { verifyPin } from './x2.ts';

// e2e/rw.slot.ts gives a slot 15 minutes; the rest is for Playwright to end it and what it started.
export const slotMinutes = 17;
export const timeLimit = 'time limit'; // the one `stop` that is nobody's fault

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

type End={line:string;fault:boolean;refused:boolean;load:boolean;cleanup:boolean};
const system={
  now:()=>performance.now(),
  sleep:async(ms:number)=>{ await wait(ms); },
  load:()=>+loadavg()[0]!.toFixed(2),
};

/**
 * Runs the slots there is time for. Exit 0 when they are done or the time is up, 1 for the harness, 3 for the Mac's load.
 * `stop` says why it ended before the last of them, or right after it for a reason that bars whatever would come next.
 */
export async function runSlots(work:Work[],{minutes,slot=slotMinutes,run,clear,say,now,sleep,load}:{
  minutes:number;slot?:number;run:(item:Work)=>Promise<End>;clear:()=>Promise<{ended:string[];left:string[]}>;say:(line:string)=>void;
}&typeof system):Promise<{faults:number;exit:number;stop?:string}> {
  const last=now()+(minutes-slot)*60_000; // the last moment a slot may start
  let faults=0;
  const row={fault:0,load:0}; // with no result between them
  const stopped=(exit:number,why:string,rest:number)=>{
    say('stopped: '+why+'; '+rest+' '+(rest===1 ? 'slot' : 'slots')+' of this call not started');
    return {faults,exit,stop:why};
  };
  // What the last slot started is gone before the next one, or the call ends here: another call's slot too, if it was killed.
  const leftover=async()=>{
    const {ended,left}=await clear();
    if (ended.length) say('ended what the last slot left running: '+ended.join('; '));
    return left.join('; ');
  };
  let left=await leftover(), stop:string|undefined;
  if (left) return stopped(1,'still running from the last slot: '+left,work.length);
  for (const [i,item] of work.entries()) {
    const rest=work.length-i;
    if (now()>last) {
      say('time limit: '+rest+' slots of this call not started');
      stop=timeLimit;
      break;
    }
    // Before the claim, while waiting costs no slot. One quiet read is enough: the slot's own admission is still the rule.
    for (let first=true;load()>=QUIET_LOAD_BELOW;first=false) {
      if (now()+QUIET_READ_EVERY_MS>last) return stopped(3,'the Mac stayed loaded (load '+load()+') for the time this call had',rest);
      if (first) say('waiting for quiet: load '+load());
      await sleep(QUIET_READ_EVERY_MS);
    }
    const end=await run(item);
    say(end.line);
    if (end.fault) { faults++; row.fault++; }
    else if (end.load) row.load++;
    else row.fault=row.load=0;
    left=await leftover();
    if (left) return stopped(1,'still running from the last slot: '+left,rest-1);
    if (end.cleanup) return stopped(1,'that slot\'s cleanup failed',rest-1);
    if (end.refused) { stop='refused'; break; } // so would every later one be, and none has been used up
    if (row.fault===2) return stopped(1,'two harness faults in a row',rest-1);
    if (row.load===2) return stopped(3,'the Mac was too loaded for two slots in a row',rest-1);
  }
  return {faults,exit:faults ? 1 : 0,...(stop && {stop})};
}

const root=fileURLToPath(new URL('../../..',import.meta.url));

async function runSlot(dir:string,ledger:string,collection:string,{key,ordinal}:Work):Promise<End> {
  const s=slot(collection,key,ordinal);
  const beside=strangers();
  begin(ledger,beside);
  const log=openSync(join(dir,'logs',key.replace(/[/:]/g,'-')+'-'+ordinal+'.log'),'w',0o600);
  const start=performance.now();
  try {
    spawnSync(join(root,'node_modules/.bin/playwright'),['test','-c','e2e/rw.config.ts','-g','native slot'],{
      // Past its limit it is killed outright, since this waits for it to go; `clear` then ends what it leaves.
      cwd:root,stdio:['ignore',log,log],timeout:(slotMinutes-1)*60_000,killSignal:'SIGKILL',
      env:{...process.env,RW_LEDGER:ledger,RW_MODE:'isolated',RW_OUTPUT:dir,RW_COLLECTION:collection,RW_KEY:key,RW_ORDINAL:String(ordinal)},
    });
  } finally { closeSync(log); }
  const {end,...rest}=slotEnd(dir,s);
  const read=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
  const seconds=(ms:number)=>(ms/1000).toFixed(1);
  const phases=rest.refused ? [] : Object.entries((read(sidecar(dir,s)) as {phases?:Record<string,number>}).phases ?? {});
  const ping=opened(dir,s) ? ', ping '+read(pathOf(dir,s))[0].probe.rtt.join(' ')+' ms' : '';
  const others=beside.length ? '; beside '+beside.length+' processes of other runs' : '';
  return {...rest,line:`${key}#${ordinal} ${end}: ${seconds(performance.now()-start)} s (${
    phases.map(([name,ms])=>name.replace('Ms','')+' '+seconds(ms)).join(', ')})${ping}${others}`};
}

async function main() {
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
  const ledger=join(realpathSync(dir),'running');
  const {faults,exit}=await runSlots(work,{...system,minutes,run:item=>runSlot(dir,ledger,collection,item),clear:()=>clear(ledger),
    say:line=>console.log(new Date().toISOString().slice(11,19)+'Z '+line)});
  console.log(`${unclaimed(dir,collection).length} of 400 slots still unclaimed, ${faults} harness faults in this call`);
  process.exitCode=exit;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) {
    console.error(error instanceof EvidenceError ? error.message : error);
    process.exitCode=2;
  }
}
