import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { own } from '../../../test/support/rw/leftovers';
import { startProducer, verifyPin, type Binding } from '../../../test/support/rw/x2';
import { REPO_ROOT } from '../launch';

export function sources() {
  const { RW_MAWS_PIN, RW_SMINOS_ROOT, RW_SMINOS_PIN, RW_PRODUCT_ROOT, RW_PRODUCT_PIN, RW_OLD_ROOT, RW_OLD_PIN } = process.env;
  if (!RW_MAWS_PIN || !RW_SMINOS_ROOT || !RW_SMINOS_PIN) throw new Error('set RW_MAWS_PIN, RW_SMINOS_ROOT and RW_SMINOS_PIN');
  verifyPin(REPO_ROOT, RW_MAWS_PIN);
  verifyPin(RW_SMINOS_ROOT, RW_SMINOS_PIN);
  if (RW_PRODUCT_ROOT || RW_PRODUCT_PIN) verifyPin(RW_PRODUCT_ROOT ?? '',RW_PRODUCT_PIN ?? '');
  const buildRoot = realpathSync(RW_PRODUCT_ROOT ?? REPO_ROOT);
  if (RW_OLD_ROOT || RW_OLD_PIN) {
    verifyPin(RW_OLD_ROOT ?? '',RW_OLD_PIN ?? '');
    if (!RW_OLD_ROOT || RW_OLD_PIN === (RW_PRODUCT_PIN ?? RW_MAWS_PIN) ||
        realpathSync(RW_OLD_ROOT) === buildRoot)
      throw new Error('prior checkout must differ from the candidate');
  }
  return {
    oldRoot:RW_OLD_ROOT && realpathSync(RW_OLD_ROOT),
    buildRoot,
    attach:(b:Binding,spawned?:Parameters<typeof startProducer>[3]) => startProducer(RW_SMINOS_ROOT,RW_SMINOS_PIN,b,spawned),
  };
}

export function scratchHome(root:string, name:string) {
  const HOME = join(root, name);
  mkdirSync(HOME,{recursive:true});
  return {HOME, GIT_CONFIG_GLOBAL:'/dev/null', GIT_CONFIG_NOSYSTEM:'1'};
}

export async function isolated<T>(body:(root:string, input:ReturnType<typeof sources>)=>Promise<T>) {
  const input = sources();
  const root = own(realpathSync(mkdtempSync('/tmp/mrb-')));
  const env = { ...process.env };
  try {
    for (const name of Object.keys(process.env)) {
      if (/^(SMINOS_|DAEMON_|MAWS_|CLAUDE|ANTHROPIC_|CLOUDFLARE_)/.test(name) && name !== 'MAWS_E2E_QUIET') delete process.env[name];
    }
    Object.assign(process.env, scratchHome(root,'runner'),{TMPDIR:root});
    return await body(root,input);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
    Object.assign(process.env,env);
    rmSync(root,{recursive:true,force:true,maxRetries:5});
  }
}
