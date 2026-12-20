// The isolated and two-machine drivers share these controls. The peer may
// select a fixture action, never its directory, contents, URL or executable.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { connectorControl, connectorReport, type ConnectorControl } from '../cua-engine';
import { browserReplay } from './depth-browser';
import { makeEcho, readEcho } from './depth-echo';
import { armDepth, readDepth, writeDepthPreload } from './depth-preload';
import { checkout, seedCheckout, startPreview, type Evidence } from './depth';
import { record } from './observation';
import type { Cell } from './scenarios';

const request = z.union([
  z.strictObject({op:z.enum(['folder','seed','change','echo','preview','release','ready','report'])}),
  z.strictObject({op:z.enum(['arm','bind']),session:z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/)}),
]);
export type DepthRequest = z.infer<typeof request>;
export type DepthReply = {
  barrier:string; folder?:string; evidence?:Evidence; workspace?:boolean; ready?:boolean; key?:string; line?:string;
  url?:string; origin?:string; file?:string;
};

export function prepareDepth(scratch:string,cell:Cell,barrier:string):{env:Record<string,string>;preload?:string} {
  if (cell.protocol === 'agent-browser') return {env:{MAWS_E2E_ENGINE_BIN:browserReplay(scratch)}};
  const kind = cell.scene.id.split('/')[1]!;
  if (cell.scene.owner === 'folder' || cell.scene.id === 'machine/upload' ||
    (cell.protocol === 'workspace' && !kind.startsWith('terminal'))) {
    return {env:{},preload:writeDepthPreload(scratch,kind,barrier)};
  }
  return {env:{}};
}

type Slot = {scratch:string; cwd:string; barrier:string; cell:Cell; ordinal:number; claudeConfigDir:string};

export function depthHost({scratch,cwd,barrier,cell,ordinal,claudeConfigDir}:Slot) {
  const kind = cell.scene.id.split('/')[1]!;
  const agent = cell.protocol === 'agent-browser';
  const workspace = cell.protocol === 'workspace' && cell.scene.owner !== 'folder' && !kind.startsWith('terminal');
  const upload = cell.scene.id === 'machine/upload';
  if (!Number.isInteger(ordinal) || ordinal<0 || ordinal>=cell.count ||
    !/^[0-9a-f]{32}$/.test(barrier.slice(0,32)) || barrier.slice(32) !== ':'+cell.key+'#'+ordinal)
    throw new Error('invalid depth slot');
  let server:Awaited<ReturnType<typeof startPreview>> | undefined;
  let connector:ConnectorControl | undefined;
  let seeded = false, closed = false;
  let session:string | undefined;
  let folder:string | undefined;
  const standalone = cell.scene.owner==='folder';
  async function run(command:DepthRequest):Promise<Omit<DepthReply,'barrier'>> {
    const input = request.parse(command);
    if (closed) throw new Error('depth fixture closed');
    switch(input.op) {
      case 'folder':
        if (!standalone || folder) break;
        // The warm background sessions share cwd. Never claim their root as
        // the sessionless subject, or create a placeholder session there.
        folder = join(cwd,'rw-folder-'+ordinal);
        mkdirSync(folder);
        if (['browse','file','diff','watch','save','save-race'].includes(kind))
          seedCheckout(folder,ordinal,kind==='diff');
        return {folder};
      case 'bind':
        if (!agent) break;
        writeFileSync(join(scratch,'depth-session'),JSON.stringify({id:input.session,config:claudeConfigDir}),{flag:'wx',mode:0o600});
        return {};
      case 'ready':
        if (!agent) break;
        return {ready:!!connectorReport(cwd)?.greeted};
      case 'seed':
        if (!workspace || seeded) break;
        seedCheckout(cwd,ordinal,kind==='diff');
        seeded = true;
        return {};
      case 'change': {
        if (!seeded || !(kind==='watch' || (kind==='save-race' && ordinal===0))) break;
        const {file,rival} = checkout(cwd,ordinal);
        writeFileSync(file,rival);
        return {};
      }
      case 'arm': {
        if ((!seeded && !upload) || session) break;
        session = input.session;
        const hash = createHash('sha256');
        if (upload) for (let i=0;i<32768;i++) hash.update(record(ordinal,i));
        armDepth(scratch,{cwd,ordinal,session,...(upload && {uploadHash:hash.digest('hex')})});
        return {};
      }
      case 'echo': {
        if (!kind.startsWith('terminal') || (standalone && !folder)) break;
        const {key,line} = makeEcho(folder ?? cwd,barrier,ordinal);
        return {key,line};
      }
      case 'preview':
        if (server || (!agent && cell.protocol!=='forward') || (standalone && !folder)) break;
        server = await startPreview(barrier);
        if (agent) {
          connector = await connectorControl(cwd);
          if (!(await connector.sequence(server.url)).ok) throw new Error('agent tab unavailable');
        }
        return {url:server.url};
      case 'release':
        if (!server) break;
        server.release();
        return {};
      case 'report': {
        if (server) {
          const {marks,origin,frames,inputs} = server;
          const click = cell.scene.start==='press';
          return {origin,evidence:{marks:click && !inputs ? [] : marks,reads:frames,repeated:Math.max(0,frames-1),
            ...(inputs !== Number(click) && inputs>0 && {violation:inputs>1 ? 'duplicate' as const:'false-state' as const})}};
        }
        if (kind.startsWith('terminal') && (!standalone || folder)) {
          return {evidence:existsSync(join(folder ?? cwd,'depth-echo.result')) ? readEcho(folder ?? cwd,barrier) : {marks:[],reads:0,repeated:0}};
        }
        const {marks,reads,repeated,violation,workspace,created} = readDepth(scratch,barrier);
        const evidence = {marks,reads,repeated,violation,...(created && {created})};
        if (seeded && (kind==='save' || kind==='save-race') && marks.length) {
          const {file,edit,rival} = checkout(cwd,ordinal);
          const wanted = kind==='save-race' ? rival : edit;
          if (!existsSync(file) || readFileSync(file,'utf8') !== wanted) evidence.violation = 'text-loss';
        }
        if (upload && session && marks.some(([name])=>name==='effect')) {
          const directory = join(cwd,'.claude','desk-uploads',session);
          const files = readdirSync(directory).filter(name=>!name.startsWith('.'));
          if (files.length!==1) evidence.violation = files.length ? 'duplicate':'text-loss';
          return {evidence,file:files.length===1 ? files[0] : undefined};
        }
        return {workspace,evidence};
      }
    }
    throw new Error('invalid depth control for slot');
  }
  return {
    async depth(command:DepthRequest):Promise<DepthReply> { return {barrier,...await run(command)}; },
    async close() { closed=true; connector?.close(); await server?.close(); },
  };
}
