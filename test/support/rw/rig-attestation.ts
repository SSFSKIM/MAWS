// Private collection inputs. The hardware must be stable across an X1 comparison;
// the actual outputs are frozen across a collection, not across product revisions.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { requireEvidence } from './evidence.ts';
import { hardwareSchema } from './paired.ts';
import { headerSchema, slotHeaderSchema } from './run.ts';
import { smallRoster, smallVersion, type Cell } from './scenarios.ts';

const machine = hardwareSchema.omit({out:true,oldOut:true});
const digest = hardwareSchema.shape.out;
const byDestination = <T extends z.ZodType>(schema:T) =>
  z.strictObject({linux:schema.optional(),macos:schema.optional()});
const rigSchema = z.strictObject({
  fixture:headerSchema.shape.rig,client:machine,targets:byDestination(machine),initiators:byDestination(machine),
});
const buildsSchema = headerSchema.pick({collection:true,rig:true,maws:true}).extend({
  client:digest,oldOut:digest.optional(),targets:byDestination(digest),initiators:byDestination(digest),
});

export function readRig(dir:string,raw:unknown) {
  const header=slotHeaderSchema.parse(raw);
  const fixture=readFileSync(join(dir,'rig.json'));
  const rigPin=createHash('sha1').update('blob '+fixture.length+'\0').update(fixture).digest('hex');
  requireEvidence(rigPin===header.rig,'wrong fixture manifest');
  const rig=rigSchema.parse(JSON.parse(fixture.toString('utf8')));
  const bytes=readFileSync(join(dir,'builds.json'));
  const builds=buildsSchema.parse(JSON.parse(bytes.toString('utf8')));
  requireEvidence(rig.client.platform==='macos' && builds.rig===rigPin && builds.collection===header.collection &&
    builds.maws===header.maws,'wrong collection builds');
  return {rig,builds,buildPin:createHash('sha256').update(bytes).digest('hex')};
}

type Slot = {collection:string;cell:Cell;ordinal:number};
type Pins = {harness:string;product:string;sminos:string;oldMaws?:string;hub?:string};
type Rig = ReturnType<typeof readRig>;

export function admission(s:Slot,raw:unknown,mode:'isolated'|'paired',pins:Pins,{rig,builds,buildPin}:Rig) {
  const header=slotHeaderSchema.parse(raw);
  requireEvidence(header.collection===s.collection && header.provider==='replay' && header.session==='mod-standin' &&
    header.maws===pins.product && header.mawsd===pins.product && header.sminos===pins.sminos &&
    header.harness===pins.harness && builds.maws===header.maws && builds.rig===header.rig &&
    builds.collection===s.collection,'wrong native source pins');
  requireEvidence((header.kind==='hardware' && header.topology==='paired') ||
    (header.kind==='isolated' && header.topology==='one-mac'),'wrong rig class');
  requireEvidence((header.kind==='hardware' && s.cell.path.includes('/')) === (mode==='paired'),'unmatched hardware route');
  requireEvidence(header.version!==smallVersion || smallRoster.some(c=>c.key===s.cell.key && s.ordinal<c.count),
    'slot outside the small baseline');
  // The pair's digest is what both actors compared, so a slot staged for another hub stops here, before its claim.
  requireEvidence(header.version!==smallVersion || header.hubSite===(mode==='isolated' ? 'loopback' : pins.hub ?? 'staging'),
    'slot staged for another hub than its collection names');
  const {scene,path}=s.cell;
  const prior=/\/(upgrade|rollback)$/.test(scene.id) || (scene.id==='B/old-peer' && path==='local');
  if (prior || pins.oldMaws!==undefined)
    requireEvidence(pins.oldMaws===header.oldMaws && pins.oldMaws!==pins.product &&
      builds.oldOut && builds.oldOut!==builds.client,'wrong prior build');

  function actor(role:'targets'|'initiators') {
    const os=path.split('/')[0];
    requireEvidence(os==='macos' || os==='linux','invalid paired route');
    const host=rig[role][os];
    const out=builds[role][os];
    requireEvidence(host && out && (role==='initiators' || host.platform===os),'missing actor declaration');
    return {...host,out};
  }
  const hardware={
    client:{...rig.client,out:builds.client,...(pins.oldMaws && {oldOut:builds.oldOut})},
    ...(mode==='paired' && {target:actor('targets')}),
    ...(mode==='paired' && scene.owner==='peer' && {initiator:actor('initiators')}),
  };
  return {header,mode,key:s.cell.key,ordinal:s.ordinal,buildPin,hardware};
}

export function verifyHardware(claim:ReturnType<typeof admission>,observed:unknown) {
  requireEvidence(isDeepStrictEqual(claim.hardware,observed),'hardware, OS build or output differs from staged rig');
}

// Actor samplers cover the Mac window, including for peer/open's initiator.
// No timestamps, load samples or private bindings enter X1.
const loadSchema=z.object({quiet:z.literal(true),valid:z.literal(true),void:z.literal(false),swapouts:z.literal(0)});
const windowSchema=z.strictObject({id:headerSchema.shape.collection,start:z.int().positive(),end:z.int().positive()});
const sidecarSchema=z.object({
  claim:z.object({hardware:z.object({client:hardwareSchema})}),valid:z.literal(true),load:loadSchema,window:windowSchema,
});
const remoteSchema=z.strictObject({
  collection:headerSchema.shape.collection,key:z.string(),ordinal:z.int(),window:windowSchema,
  target:loadSchema,initiator:loadSchema.optional(),
  control:z.strictObject({target:loadSchema,initiator:loadSchema}).optional(),
});

const claimSchema=z.object({claim:sidecarSchema.shape.claim});
/** The claim this header, rig and slot admit, which a sidecar has to carry whether or not its attempt was valid. */
export function matchClaim(s:Slot,raw:unknown,rig:Rig,record:unknown) {
  const header=slotHeaderSchema.parse(raw);
  const parsed=claimSchema.safeParse(record);
  const paired=header.kind==='hardware' && s.cell.path.includes('/');
  const expected=parsed.success && admission(s,header,paired?'paired':'isolated',{
    harness:header.harness,product:header.maws,sminos:header.sminos,
    oldMaws:parsed.data.claim.hardware.client.oldOut ? header.oldMaws : undefined,
    hub:header.version===smallVersion && header.hubSite!=='staging' ? header.hubSite : undefined,
  },rig);
  requireEvidence(expected && isDeepStrictEqual((record as {claim:unknown}).claim,expected),'unmatched shard');
  return expected;
}

export function attest(s:Slot,raw:unknown,rig:Rig,record:unknown,remote?:unknown) {
  const header=slotHeaderSchema.parse(raw);
  const parsed=sidecarSchema.safeParse(record);
  requireEvidence(parsed.success,'invalid or missing load window');
  const {window}=parsed.data;
  const expected=matchClaim(s,header,rig,record);
  requireEvidence(window.end>=window.start,'unmatched shard');
  if (expected.mode!=='paired') return;
  const audit=remoteSchema.safeParse(remote);
  requireEvidence(audit.success && audit.data.collection===s.collection && audit.data.key===s.cell.key &&
    audit.data.ordinal===s.ordinal && isDeepStrictEqual(audit.data.window,window) &&
    !!audit.data.initiator===!!expected.hardware.initiator && !!audit.data.control===(s.cell.scene.id==='peer/spawn'),'invalid or missing target load window');
}

// Calibration follows quiet admission. The last end mark freezes the observer
// before audits/teardown; interruption still has to release its sampler.
export function loadWindow<T>(begin:()=>Promise<()=>T>) {
  const id=randomBytes(16).toString('hex');
  let requested=false;
  let start=0;
  let stop:(()=>T)|undefined;
  let result:{window:{id:string;start:number;end:number};load:T}|undefined;
  return {
    id,
    async admit() {
      requireEvidence(!requested,'duplicate load admission');
      requested=true;
      stop=await begin();
      start=Date.now();
    },
    endLoad() {
      if (result) return;
      requireEvidence(stop,'measurement outside load guard');
      const read=stop;
      stop=undefined;
      result={window:{id,start,end:Date.now()},load:read()};
    },
    finish() {
      requireEvidence(result,'incomplete measurement window');
      return result;
    },
    close() { stop?.(); stop=undefined; return result; },
  };
}
