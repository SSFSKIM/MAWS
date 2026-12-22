// Lifted from apps/sheet-page/src/jitless.ts: zod compiles a fast path for an object schema with `new Function` where it
// may, and finds out whether it may by trying once, which the site's policy (no `eval`, worker/policy.ts) refuses and
// the browser reports as a violation. The page parses the hub's answers with the shared schemas, so it tells zod not to
// try. Imported first by main.tsx.
import { z } from 'zod';

z.config({ jitless: true });
