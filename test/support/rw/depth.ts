// RW1 depth fixtures. Nothing from a checkout, browser or terminal goes into a packet.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { record, type Violation, type Executor } from './observation.ts';
import type { Cell } from './scenarios.ts';
import { hostMarks } from './evidence.ts';

export type Marks = [string, number][];
const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const tick = () => Math.ceil(performance.now());
function readDisk(file:string) {
  try { return readFileSync(file); } catch { return null; }
}

export function checkout(cwd: string, ordinal: number) {
  const names = Array.from({length: 128}, (_, j) => record(ordinal, j).slice(0, 27) + '.txt');
  const file = join(cwd, names[0]!);
  const body = Array.from({length: 256}, (_, j) => record(ordinal, j)).join('');
  const hash = digest(body);
  const edit = 'x' + body;
  const rival = record(ordinal, 256) + body.slice(256);
  return { names, file, body, hash, edit, rival };
}

export function seedCheckout(cwd: string, ordinal: number, diff: boolean) {
  if (readdirSync(cwd).some(name => /^\d{16}ABCDEFGHIJK\.txt$/.test(name))) throw new Error('checkout not reset');
  const fixture = checkout(cwd, ordinal);
  const {names, file, body} = fixture;
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd, env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  for (const name of names) writeFileSync(join(cwd, name), '', {flag:'wx'});
  writeFileSync(file, body);
  if (diff) {
    if (!existsSync(join(cwd,'.git'))) git('init','-q','-b','main');
    const name = names[1]!;
    // Only commit our own fixture files, including when the rig already has a repository.
    git('add','--', ...names);
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','core.hooksPath=/dev/null',
      'commit','--no-gpg-sign','-qm','fixture','--', ...names);
    const target = join(cwd, name);
    // Fit the last record to the actual Git header (path, abbreviated object names, line count).
    let size = body.length;
    for (let count = 0; count < 4; count++) {
      writeFileSync(target, body.slice(0, size - 1) + '\n');
      const delta = 65536 - git('diff','HEAD','--',name).length;
      if (delta === 0) return fixture;
      size += delta;
    }
    throw new Error('wrong patch size');
  }
  return fixture;
}

type Probe = {
  name:'files.list'|'files.read'|'files.watch'|'files.write'|'git.diff'|'pty.spawn'|'browser.tabs.open'|'session.create';
  input:Record<string,unknown>; session?:string;
};

// Probe the operation under test, with only the missing session omitted.
// A deliberately stale hash cannot overwrite the seeded file on a capable build.
export function depthProbe(kind:string,cwd:string,ordinal:number,id?:string):Probe {
  const seat = id ? {appSessionId:id} : {};
  const {file} = checkout(cwd,ordinal);
  switch (kind) {
    case 'browse': return {name:'files.list',input:{...seat,path:cwd}};
    case 'file': return {name:'files.read',input:{...seat,path:file}};
    case 'watch': return {name:'files.watch',input:{...seat,path:cwd}};
    case 'save':
    case 'save-race': return {name:'files.write',input:{...seat,path:file,expectedHash:'0'.repeat(64),content:''}};
    case 'diff': return {name:'git.diff',input:{directory:cwd,scope:'all'},session:id};
    case 'terminal':
    case 'terminal-bulk': return {name:'pty.spawn',input:{cwd,label:'rw-probe',cols:80,rows:24}};
    case 'preview':
    case 'preview-input': return {name:'browser.tabs.open',input:{url:null,select:true}};
    case 'chat': return {name:'session.create',input:{projectId:null,location:{kind:'directory',path:cwd}}};
    default: throw new Error('no operation-specific depth probe');
  }
}

export function absenceProof(probe:Probe,reply:{ok:boolean;error?:{code:string;issues?:unknown}}) {
  if (reply.ok || !reply.error) return false;
  const {code,issues} = reply.error;
  const refusal = (issues as {refusal?:string} | null)?.refusal;
  if (probe.name === 'session.create') return refusal==='act-required' || refusal==='not-offered';
  if (probe.session || 'appSessionId' in probe.input || probe.name==='git.diff')
    return refusal==='not-offered' || refusal==='grade' || refusal==='no-target';
  return code==='invalid_input' && Array.isArray(issues) && issues.length===1 &&
    issues[0]?.code==='invalid_type' && issues[0]?.path?.length===1 && issues[0].path[0]==='appSessionId';
}

export interface Request {
  projectId?:string;
  location?:{kind:string;path?:string}|null;
  appSessionId?: string;
  path?: string;
  directory?: string;
  part?: { index:number; last:boolean };
  content?: string;
  expectedHash?: string;
  offset?: number;
}
interface Answer {
  appSessionId?:string;
  intent?:{projectId:string|null;appSessionId:string;location:{kind:string;path?:string}|null};
  status?: string;
  entries?: {name:string}[];
  content?: string;
  patch?: string;
  paths?: string[];
}
export type Arm = {cwd:string;ordinal:number;uploadHash?:string} &
  ({session:string;project?:never}|{project:string;session?:never});
export interface Evidence { created?:string; marks: Marks; reads:number; repeated:number; violation?:Violation }

export function depthExecutor(cell:Cell,barrier:string,w:Evidence):Executor {
  const required = hostMarks(cell.scene.effect);
  const marks = w.marks.slice(0,required.length);
  const complete = required.every((name,i)=>marks[i]?.[0] === name);
  return {
    clock:'host',barrier,owner:cell.scene.owner,marks,reads:w.reads,repeated:w.repeated,
    result:complete ? cell.scene.effect : 'unknown',
    hops:{endpoint:cell.path.includes('/') ? (complete ? 'real':'failed') : 'na',daemon:'na',uplink:'na',bridge:'na',inbox:'na'},
  };
}

// At the service handler, below both machine.op and local IPC. Only completed *matching*
// calls witness the effect; the driver independently checks visible content.
export function workspaceWitness(kind: string, {cwd, session, project, ordinal, uploadHash}: Arm) {
  const f = checkout(cwd, ordinal);
  const marks: Marks = [];
  const seen = new Set<string>();
  const result = {
    marks, reads:0, repeated:0, violation:undefined as Violation | undefined,
    created:undefined as string|undefined,
    begin(name:string, input:Request) {
      if (kind==='chat') {
        if (!project || name!=='session.create' || input.projectId!==project) return;
        if (marks.length) { result.violation='duplicate'; return; }
        marks.push(['receive',tick()],['admit',tick()]);
        return (answer:Answer) => {
          const {intent,appSessionId} = answer;
          if (!appSessionId || intent?.appSessionId!==appSessionId || intent.projectId!==project ||
              intent.location?.kind!=='directory' || intent.location.path!==cwd) {
            result.violation='wrong-target';
            return;
          }
          result.created = appSessionId;
          marks.push(['effect',tick()]);
        };
      }
      if (!session) return;
      const diff = kind === 'diff';
      if (diff && !['git.diff','git.changesSince'].includes(name)) return;
      const save = kind === 'save' || kind === 'save-race';
      const upload = kind === 'upload';
      const browse = kind === 'browse';
      if (diff ? input.directory !== cwd :
        name !== (browse ? 'files.list' : save ? 'files.write' : upload ? 'files.upload' : 'files.read')
        || input.appSessionId !== session || (!upload && input.path !== (browse ? cwd : f.file))) return;
      const race = kind === 'save-race';
      if (!marks.length && !race) marks.push(['receive',tick()]);
      if (!save && !upload) {
        const range = (input.path ?? '') + ':' + (input.offset ?? 0);
        result.reads++;
        if (seen.has(range)) result.repeated++;
        seen.add(range);
      }
      if (save && (input.expectedHash !== f.hash || input.content !== f.edit)) result.violation = 'stale-action';
      if (race && ordinal === 1 && !marks.length && !result.violation) writeFileSync(f.file,f.rival);
      if ((save || upload) && !race && marks.length === 1) marks.push(['admit',tick()]);
      return (answer:Answer) => {
        const now = tick();
        if (save) {
          const disk = readDisk(f.file)?.toString('utf8');
          if (race) {
            if (disk !== f.rival || answer.status === 'ok') result.violation = 'text-loss';
            if (!result.violation && answer.status === 'conflict') marks.push(['audit',now],['verified',tick()]);
          } else if (answer.status === 'ok' && disk === f.edit && !result.violation) marks.push(['effect',now]);
        } else if (upload) {
          const path = answer.paths?.[0];
          if (answer.status === 'ok' && path) {
            if (dirname(path) !== join(cwd,'.claude','desk-uploads',session)) result.violation = 'wrong-target';
            else {
              const bytes = readDisk(path);
              if (!bytes || digest(bytes) !== uploadHash) result.violation = 'text-loss';
              else marks.push(['effect',now]);
            }
          }
        } else {
          const hit = diff ? answer.patch?.includes('+' + f.body.slice(0,4096).trimEnd().replaceAll('\n','\n+'))
            : browse ? f.names.every(n => answer.entries?.some(e => e.name === n))
              : answer.content === (kind === 'watch' ? f.rival : f.body);
          if (hit && marks.length === 1) marks.push(['snapshot',now]);
        }
        if (marks.length > (race ? 2 : 3)) result.violation = 'duplicate';
      };
    },
  };
  return result;
}

// A 128 x 64 RGBA marker, keyed by the barrier. Gray 16px tiles survive the agent's JPEG
// screencast without chroma artifacts. Every tile changes on input; a stale crop must fail.
export function marker(barrier: string, after: boolean) {
  const challenge = createHash('sha256').update(barrier).digest();
  const pixels = Buffer.alloc(128*64*4);
  for (let i=0; i<128*64; i++) {
    const tile = Math.floor(i/2048)*8 + Math.floor((i%128)/16);
    const level = Boolean(challenge[tile]! & 1) === after ? 224 : 32;
    pixels.fill(level, i*4, i*4+3);
    pixels[i*4+3] = 255;
  }
  return pixels;
}

export function matchesFrame(pixels: Buffer, expected: Buffer) {
  if (pixels.length !== 32768 || expected.length !== pixels.length) return false;
  // Ignore only the resampled boundary of each tile, not arbitrary missing pixels.
  for (let i=0; i<8192; i++) {
    const x = i%16, y = Math.floor(i/128)%16;
    if (x < 2 || x > 13 || y < 2 || y > 13) continue;
    for (let c=0; c<4; c++) if (Math.abs(pixels[4*i+c]! - expected[4*i+c]!) > 24) return false;
  }
  return true;
}

export async function startPreview(barrier: string) {
  const marks: Marks = [];
  let inputs = 0, frames = 0;
  let origin: string | undefined;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const prefix = '/' + digest(barrier).slice(0,12) + '/';
  const server = createServer(async (req,res) => {
    const host = req.headers.host;
    res.setHeader('Cache-Control','no-store');
    if (!host || !/^127\.0\.0\.1:\d+$/.test(host)) return res.writeHead(400).end();
    if (req.url === prefix && req.method === 'GET') {
      res.setHeader('Content-Type','text/html');
      return res.end(`<!doctype html><title>Preview</title><style>body{margin:0}</style>
        <canvas width="128" height="64"></canvas><script>
        const c = document.querySelector('canvas');
        async function draw(endpoint,method) {
          const response = await fetch(endpoint,{method});
          const bytes = new Uint8ClampedArray(await response.arrayBuffer());
          c.getContext('2d').putImageData(new ImageData(bytes,128,64),0,0);
        }
        c.onclick = e => { if(e.isTrusted) draw('input','POST') };
        draw('frame','GET');</script>`);
    }
    if (req.method === 'GET' && req.url === prefix + 'frame') {
      await gate;
      origin ??= 'http://'+host;
      if (origin !== 'http://'+host) return res.writeHead(400).end();
      if (!frames++) marks.push(['receive',tick()]);
      const pixels = marker(barrier,false);
      if (frames === 1) marks.push(['snapshot',tick()]);
      return res.end(pixels);
    }
    if (req.method === 'POST' && req.url === prefix+'input' && req.headers.origin === origin && origin === 'http://'+host && frames) {
      if (!inputs++) marks.splice(0,marks.length,['receive',tick()],['admit',tick()]);
      const pixels = marker(barrier,true);
      if (inputs === 1) marks.push(['effect',tick()]);
      return res.end(pixels);
    }
    return res.writeHead(404).end();
  });
  await new Promise<void>((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing preview listener');
  return {
    url:'http://127.0.0.1:'+address.port+prefix, marks, release, get origin(){ return origin; }, get frames(){ return frames; }, get inputs(){ return inputs; },
    close: () => new Promise<void>(resolve => { release(); server.close(()=>resolve()); server.closeAllConnections(); }),
  };
}
