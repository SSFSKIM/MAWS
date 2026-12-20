import { existsSync, realpathSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Module } from 'node:module';
import { dirname, join } from 'node:path';
import { workspaceWitness, type Arm, type Request } from './depth';

type Handler = (input:Request, context:unknown) => unknown;
type Bus = {register(name:string, handler:Handler):void};
type Services = {startSpine(deps:{bus:Bus}):unknown};

export function install(scratch:string, kind:string, barrier:string) {
  const arm = join(scratch,'depth-arm');
  const result = join(scratch,'depth-result');
  let witness:ReturnType<typeof workspaceWitness> | undefined;
  let workspace = false;
  function publish() {
    writeFileSync(result+'.new',JSON.stringify({
      barrier, workspace, created:witness?.created, marks:witness?.marks ?? [], reads:witness?.reads ?? 0,
      repeated:witness?.repeated ?? 0, violation:witness?.violation,
    }));
    renameSync(result+'.new',result);
  }

  const service = join(dirname(realpathSync(process.argv[1]!)), 'services.js');
  const loader = Module.prototype as unknown as {load(this:NodeModule, filename:string):void};
  const load = loader.load;
  loader.load = function(this:NodeModule, filename:string) {
    load.call(this,filename);
    if (filename !== service) return;
    loader.load = load;
    const entry = this.exports as Services;
    this.exports = {
      ...entry,
      startSpine(deps:{bus:Bus}) {
        const register = deps.bus.register;
        const observed:Bus = { ...deps.bus, register(name,handler) {
          workspace ||= /^(workspace\.|folder\.|machine\.workspace|machine\.folders\.open)/.test(name);
          if (!(kind==='chat' && name==='session.create') && !['files.read','files.list','files.upload','files.write','git.diff','git.changesSince'].includes(name)) {
            return register(name,handler);
          }
          register(name,async (input,context) => {
            if (!witness && existsSync(arm)) witness = workspaceWitness(kind,JSON.parse(readFileSync(arm,'utf8')) as Arm);
            const finish = witness?.begin(name,input);
            try {
              const answer = await handler(input,context);
              if (finish) finish(answer as Parameters<typeof finish>[0]);
              return answer;
            } finally {
              if (finish) publish();
            }
          });
        }};
        const root = entry.startSpine({...deps,bus:observed});
        publish();
        return root;
      },
    };
  };
}
