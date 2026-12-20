/* global module */
const {env,pid}=module.require('node:process');
const {join}=module.require('node:path');
if (env.MAWS_E2E!=='1' || !env.MAWS_USER_DATA) throw new Error('watch observer requires a scratch daemon');
module.require('./watch.cjs').decorate();
module.require('node:fs').writeFileSync(join(env.MAWS_USER_DATA,'rw-watch.pid'),String(pid),{mode:0o600});
