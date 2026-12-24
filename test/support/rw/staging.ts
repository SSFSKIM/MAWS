// A fresh scratch root for every slot (paired.md, "A fresh profile for every slot"). One private master per actor, taken
// once after enrollment and only ever read here, is copied into a new root under a generation both actors share.
// Reasons are fixed texts: a path, an account, a key or a host never leaves this module.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { check, checkProfile, identity, machineListings, pairedAdmission, privatePath, readManifest, readPrivate, stagedHub, stateDigest, withdrawn,
  type Client, type Manifest, type Profile, type Stage } from './paired.ts';

export class StagingError extends Error {}
function must(ok:unknown,reason:string):asserts ok { if (!ok) throw new StagingError(reason); }

type Role = Manifest['role'];
const masterOf = (file:string,role:Role) => join(dirname(file),'master-'+role);
const endpoint = 'mawsd/endpoint/';
// What an enrollment consists of; everything else in a profile is a slot's own or a cache the hub fills again.
const enrolled:Record<Role,{needed:string[];optional:string[];pending:string[]}> = {
  client:{needed:['device/keys.json','org/registration.json','org/chain.json','org/access.json'],
    optional:['org/signing.json','org/grants.json'],pending:['device/keys.next.json','device/keys.retired.json']},
  target:{needed:['machine.json',...['machine-key','grants','org','enrollment','records-authority'].map(name => endpoint+name+'.json')],
    optional:[endpoint+'legacy.json',endpoint+'policy.json'],
    pending:['provisioning','retirement','delegation'].map(name => endpoint+name+'.json')},
};
const profiles = (m:Manifest):Profile[] => m.role === 'target' ? ['p'] : ['p',...(m.control ? ['control' as const] : []),...(m.responder ? ['responder' as const] : [])];

function put(file:string,bytes:Buffer|string) {
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  writeFileSync(file,bytes,{flag:'wx',mode:0o600});
}
// Written whole beside its name, then renamed over it, so an interrupted run leaves the old manifest or the new one.
function saveManifest(file:string,m:Manifest) {
  const next = file+'.'+randomBytes(6).toString('hex');
  put(next,JSON.stringify(m,null,2)+'\n');
  renameSync(next,file);
}

// Every name, mode, size and byte, so a file an app or daemon added counts as a change like an edited one.
function seal(master:string) {
  const hash = createHash('sha256');
  function walk(path:string) {
    const file = join(master,path);
    const stat = lstatSync(file);
    const dir = stat.isDirectory();
    check(dir || (stat.isFile() && stat.nlink === 1));
    hash.update(JSON.stringify([path,stat.mode & 0o777,stat.uid,dir ? null : stat.size])+'\n');
    if (dir) for (const name of readdirSync(file).sort()) walk(join(path,name));
    else hash.update(readFileSync(file));
  }
  for (const name of readdirSync(master).sort()) if (name !== 'seal.json') walk(name);
  return hash.digest('hex');
}

type Held = {state?:unknown};
function headOf(role:Role,profile:string) {
  const {state} = (role === 'client' ? z.object({chain:z.array(z.unknown())}).parse(readPrivate(join(profile,'org/chain.json'))).chain.at(-1) :
    z.object({head:z.unknown()}).parse(readPrivate(join(profile,endpoint+'org.json'))).head) as Held;
  return {digest:stateDigest(state),state};
}

// Longer than a slot's own limit (rw.slot.ts), so a sign-in cannot end inside the slot this root is for.
const SLOT_MS = 25*60_000;
const WEEKLY_MS = 7*86_400_000 - 2*3_600_000;
function usable(m:Manifest,stage:Stage,master:string) {
  for (const role of profiles(m)) {
    const {digest,state} = headOf(m.role,join(master,role));
    must(digest === m.pair.head,'the master snapshot\'s org state is not the one the manifest names; take a new snapshot on both actors');
    if (m.role === 'client') {
      const {expires} = z.object({expires:z.string()}).parse(readPrivate(join(master,role,'org/access.json')));
      must(Date.parse(expires) > Date.now() + SLOT_MS,'a hub sign-in in the master snapshot ends before a slot would; sign in again and take a new snapshot');
      // The app asks an admin's device for its weekly signature at a window's focus, once a day by a date kept in
      // signing.json. Every fresh root forgets that date, so it would ask inside every slot.
      const {issued,members} = z.object({issued:z.string(),members:z.array(z.object({id:z.string(),role:z.string()}))}).parse(state);
      must(members.find(member => member.id === m.pair.member)?.role !== 'admin' || Date.now() - Date.parse(issued) < WEEKLY_MS,
        'the org state is due for its weekly signature, which the app would ask for during a slot; sign it, then take a new snapshot');
    }
    checkProfile(m,stage,role,master);
  }
}

// Whether anything still uses a root: a process that names it (the app's helpers, the daemon and every host do), or the
// slot's runner, which names none until it launches one and so leaves its pid.
function inUse(root:string) {
  const pid = existsSync(join(root,'run/pid')) ? readFileSync(join(root,'run/pid'),'utf8').trim() : '';
  const list = execFileSync('/bin/ps',['-axww','-o','pid=,command='],{encoding:'utf8',maxBuffer:64*1024*1024});
  return list.split('\n').some(line => {
    const [,id,command] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    return id !== undefined && +id !== process.pid && (command.includes(root+'/') || (id === pid && /playwright|paired-target/.test(command)));
  });
}

// A helper whose connection was lost stops on its own within this; anything still there after it is not leaving.
export const patience = {ms:45_000};
function running(root:string) {
  for (const until = performance.now()+patience.ms;inUse(root);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500))
    if (performance.now() >= until) return true;
  return false;
}

// What the last slot's own profile says has advanced since the master was taken: a copy of the master would take the
// device or the machine back behind it. It is the newest word on the hub this offline step has.
function advanced(m:Manifest,master:string,root:string) {
  for (const role of profiles(m)) {
    const [now,then] = [join(root,role),join(master,role)];
    const same = (name:string) => isDeepStrictEqual(readPrivate(join(now,name)),readPrivate(join(then,name)));
    must(headOf(m.role,now).digest === headOf(m.role,then).digest,'the org state moved since the master snapshot; take a new snapshot on both actors');
    if (m.role === 'client') {
      const stands = (profile:string) => z.object({signedOut:z.boolean(),device:z.string(),rekey:z.unknown().optional()}).parse(readPrivate(join(profile,'org/registration.json')));
      must(!stands(now).signedOut,'the last slot\'s profile was signed out; sign in again and take a new snapshot');
      const issued = (profile:string) => existsSync(join(profile,'org/grants.json')) ?
        z.object({issued:z.array(z.unknown())}).parse(readPrivate(join(profile,'org/grants.json'))).issued : [];
      must(isDeepStrictEqual(stands(now),stands(then)) && same('device/keys.json') && isDeepStrictEqual(issued(now),issued(then)),
        'a device key, enrollment or grant changed since the master snapshot; take a new snapshot');
    } else must(['machine-key','enrollment','grants'].every(name => same(endpoint+name+'.json')),
      'a machine key, enrollment or grant changed since the master snapshot; take a new snapshot');
  }
}

function open(file:string,role:Role,harness:string) {
  const m = role === 'client' ? readManifest(file,'client') : readManifest(file,'target');
  must(m.roots.harness === realpathSync(harness),'run from the harness checkout the manifest names');
  return {m,stage:stagedHub(m,harness),master:masterOf(file,role)};
}

// Copies the enrollment out of the manifest's current root: the one the operator enrolled, or, when the org has moved or
// a sign-in was renewed, the last slot's. The manifest then names that root's org state.
export function snapshot(file:string,role:Role,harness:string,replace=false) {
  const {m,stage,master} = open(file,role,harness);
  must(replace || !existsSync(master),'a master snapshot already exists; say replace to take another');
  must(existsSync(m.roots.scratch),'the manifest\'s scratch root is gone; enroll again');
  must(!running(m.roots.scratch),'the profile is still running');
  const {needed,optional,pending} = enrolled[role];
  for (const profile of profiles(m)) for (const name of pending)
    must(!existsSync(join(m.roots.scratch,profile,name)),'the profile has pending enrollment work; settle it first');
  const next = {...m,pair:{...m.pair,head:headOf(role,join(m.roots.scratch,'p')).digest}} as Manifest;
  const made = mkdtempSync(master+'-');
  try {
    for (const profile of profiles(m)) for (const name of [...needed,...optional]) {
      const from = join(m.roots.scratch,profile,name);
      if (optional.includes(name) && !existsSync(from)) continue;
      privatePath(from);
      put(join(made,profile,name),readFileSync(from));
    }
    usable(next,stage,made);
    put(join(made,'seal.json'),JSON.stringify({version:1,digest:seal(made)}));
    const old = made+'-old';
    if (existsSync(master)) renameSync(master,old);
    renameSync(made,master);
    rmSync(old,{recursive:true,force:true});
  } catch (error) {
    rmSync(made,{recursive:true,force:true});
    throw error;
  }
  if (next.pair.head !== m.pair.head) saveManifest(file,next);
  return master;
}

const marker = 'restaged.json';
// How many slots pass a withdrawn listing on. The daemon writes a withdrawal before it sends it, and sends every one its
// file holds again at each welcome; nothing on disk says the hub took it. A few slots' welcomes are its resends, and the
// bound keeps every slot's welcome the same size.
const resends = 3;
function removeOurs(root:string,role:Role) {
  // The mark is this tool's, and names the generation it made the root for: a root staged again by hand is not ours.
  const mine = (name:string) => { try { return z.object({generation:z.string(),role:z.literal(role)}).parse(readPrivate(join(root,name))); } catch { return null; } };
  const mark = mine(marker);
  if (!mark || !isDeepStrictEqual(mark,mine('binding.json')) || realpathSync(root) !== root || dirname(root) !== realpathSync('/tmp')) return false;
  // The new root already stands; one that will not go is left for the operator, and said so by `removed`.
  try { rmSync(root,{recursive:true,force:true}); } catch { return false; }
  return true;
}

function prepare(file:string,role:Role,harness:string,generation:string,lost=false) {
  const {m,stage,master} = open(file,role,harness);
  must(existsSync(master),'no master snapshot beside the manifest; take one after enrollment');
  let digest:string|undefined;
  try {
    privatePath(master,true);
    digest = z.strictObject({version:z.literal(1),digest:z.string()}).parse(readPrivate(join(master,'seal.json'))).digest;
    check(digest === seal(master));
  } catch { throw new StagingError('the master snapshot changed since it was taken; enroll or snapshot again, never repair it'); }
  usable(m,stage,master);
  const last = m.roots.scratch;
  const had = existsSync(last);
  let listings:ReturnType<typeof machineListings> = {};
  let sent:Record<string,number> = {};
  must(had || role === 'client' || lost,'the last slot\'s root on the target is gone, and with it the list of sessions it left at the hub; clear them, then say lost');
  if (had) {
    must(!running(last),'the last slot is still running');
    advanced(m,master,last);
    // The hub keeps a machine's listings until that machine withdraws them, and the daemon withdraws, at sminos's first
    // restatement, those its own file names that no session answers for. Losing the file would leave each slot's sessions
    // in every later roster. A withdrawn one goes on for `resends` slots.
    if (role === 'target' && existsSync(join(last,'p',endpoint+'listings.json'))) {
      try { listings = machineListings(readPrivate(join(last,'p',endpoint+'listings.json')),stage.org.id,identity(m).ref); }
      catch { throw new StagingError('the last slot\'s listings are not this machine\'s'); }
      const before = z.object({sent:z.record(z.string(),z.int())}).safeParse(existsSync(join(last,marker)) ? readPrivate(join(last,marker)) : null);
      sent = Object.fromEntries(Object.entries(listings).filter(([,entry]) => withdrawn(entry))
        .map(([session]) => [session,(before.data?.sent[session] ?? 0)+1]));
      listings = Object.fromEntries(Object.entries(listings).filter(([session]) => (sent[session] ?? 0) <= resends));
    }
  }
  const root = mkdtempSync(join(realpathSync('/tmp'),'rw-'));
  try {
    chmodSync(root,0o700);
    (function copy(path:string) {
      for (const name of readdirSync(join(master,path))) {
        const child = join(path,name);
        if (lstatSync(join(master,child)).isDirectory()) copy(child);
        else if (child !== 'seal.json') put(join(root,child),readFileSync(join(master,child)));
      }
    })('');
    const carried = Object.keys(listings).length;
    if (carried) put(join(root,'p',endpoint+'listings.json'),JSON.stringify(listings));
    const notified = join(last,'p',endpoint+'notified.json'); // the pending counts the hub was told, settled as each is withdrawn
    if (role === 'target' && had && existsSync(notified)) { privatePath(notified); put(join(root,'p',endpoint+'notified.json'),readFileSync(notified)); }
    put(join(root,'binding.json'),JSON.stringify({generation,role}));
    put(join(root,marker),JSON.stringify({generation,role,sent}));
    const next = {...m,pair:{...m.pair,generation},roots:{...m.roots,scratch:root}} as Manifest;
    for (const profile of profiles(m)) checkProfile(next,stage,profile);
    check(digest === seal(master));
    return {
      carried,
      commit() { saveManifest(file,next); return {carried,removed:had && removeOurs(last,role)}; },
      discard() { rmSync(root,{recursive:true,force:true}); },
    };
  } catch (error) {
    rmSync(root,{recursive:true,force:true});
    throw error;
  }
}

export const restage = (file:string,role:Role,harness:string,generation:string,lost=false) => prepare(file,role,harness,generation,lost).commit();

const said = z.strictObject({carried:z.int().nonnegative(),removed:z.boolean()});
const apart = (pair:object) => ({...pair,generation:undefined});

// The target's half, answered by its fixed helper. The pairs may differ in nothing but the generation this replaces.
export function restageTarget(file:string,harness:string,input:unknown):{restaged:z.infer<typeof said>}|{refused:string} {
  try {
    const {pair,generation,lost} = z.strictObject({pair:z.looseObject({}),generation:z.string().regex(/^[0-9a-f]{32}$/),lost:z.boolean().optional()}).parse(input);
    const m = readManifest(file,'target');
    must(isDeepStrictEqual(apart(m.pair),apart(pair)),'the two manifests name different pairs');
    return {restaged:restage(file,'target',harness,generation,lost)};
  } catch (error) {
    return {refused:reason(error)};
  }
}

type Channel = {ask(op:string,params:{input:unknown}):Promise<Record<string,unknown>>;close():Promise<unknown>};
// The client's root is made and checked first and its manifest written last, so whatever stops this leaves it on the
// slot it had. A target that already went on has a newer generation, which the next run replaces on both.
export async function restageBoth(file:string,harness:string,connect:(m:Client,config:string)=>Channel,lost=false) {
  const {manifest:m,config} = pairedAdmission(file);
  must(!m.pair.initiator && !m.initiatorAlias,'a peer-RPC pair needs a one-use seat key for each slot; stage it by hand');
  const generation = randomBytes(16).toString('hex');
  const mine = prepare(file,'client',harness,generation);
  try {
    const channel = connect(m,config);
    let reply:Record<string,unknown>;
    try { reply = await channel.ask('restage',{input:{pair:m.pair,generation,...(lost && {lost})}}); }
    catch { throw new StagingError('target: no answer from the fixture channel'); }
    finally { await channel.close().catch(() => {}); }
    must(typeof reply.refused !== 'string','target: '+reply.refused);
    const target = said.parse(reply.restaged);
    return {client:mine.commit(),target};
  } catch (error) {
    mine.discard();
    throw error;
  }
}

export const reason = (error:unknown) => error instanceof StagingError ? error.message :
  error instanceof Error && /^(paired staging profile|expected a private)/.test(error.message) ? error.message : 'could not restage: unreadable manifest, profile or scratch directory';
