// node listing.mjs <boardDir>: the listing a revising agent is given before it reads anything (paths with sizes).
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
const el = path.join(dir, "elements");
for (const f of fs.readdirSync(el).sort()) console.log(`elements/${f}\t${fs.statSync(path.join(el, f)).size}`);
