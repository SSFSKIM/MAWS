// Prints a run's rows, one JSON line each: node show.mjs [<run dir>] [<row prefix>]
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : join(here, 'runs', readdirSync(join(here, 'runs')).sort().pop());
for (const r of JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'))) if (!process.argv[3] || r.row.startsWith(process.argv[3])) console.log(JSON.stringify(r));
