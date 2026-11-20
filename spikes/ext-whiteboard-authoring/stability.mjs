// node stability.mjs <boardDir> [mode]: load the board twice with no change and compare what the page would write
// (Q3). "naive" is every element serialised as the page holds it; "patch" is the page's actual write rule (only fields
// that changed since load, patched onto the file's own text), which must be empty after a load with no edit.
import fs from "node:fs";
import path from "node:path";
import { ROOT, startServer, launch, openBoard, readBoard } from "./lib.mjs";

const [dir, modeArg] = process.argv.slice(2);
const mode = modeArg || (path.basename(dir).startsWith("A-") ? "A-repair" : "B");
const { server, url } = await startServer();
const browser = await launch();
const loads = [];
for (let i = 0; i < 2; i++) {
  const { context, page } = await openBoard(browser, url, dir, mode);
  loads.push(await page.evaluate(() => window.__wb.serialize()));
  await context.close();
}
await browser.close(); server.close();

const disk = readBoard(dir);
const diffKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
const sameAcrossLoads = [];
for (const p of new Set([...Object.keys(loads[0].naive), ...Object.keys(loads[1].naive)])) {
  if (loads[0].naive[p] !== loads[1].naive[p]) sameAcrossLoads.push({ path: p, keys: loads[0].naive[p] && loads[1].naive[p] ? diffKeys(JSON.parse(loads[0].naive[p]), JSON.parse(loads[1].naive[p])) : ["missing"] });
}
const geo = (els) => Object.fromEntries(els.map((e) => [e.id, JSON.stringify([e.x, e.y, e.width, e.height, e.points ?? null, e.index])]));
const g0 = geo(loads[0].elements), g1 = geo(loads[1].elements);
const geometryDiffers = Object.keys({ ...g0, ...g1 }).filter((id) => g0[id] !== g1[id]);
const vsDisk = {};
let filesDiffering = 0;
for (const [p, text] of Object.entries(loads[0].naive)) {
  if (!(p in disk)) { vsDisk[p] = ["not on disk"]; filesDiffering++; continue; }
  const keys = diffKeys(JSON.parse(text), JSON.parse(disk[p]));
  if (keys.length) { filesDiffering++; for (const k of keys) vsDisk[k] = (vsDisk[k] || 0) + 1; }
}
const out = {
  board: dir, mode,
  idsSame: JSON.stringify(Object.keys(g0).sort()) === JSON.stringify(Object.keys(g1).sort()),
  geometryDiffersAcrossLoads: geometryDiffers,
  naiveDiffersAcrossLoads: sameAcrossLoads,
  naiveVsDisk: { files: Object.keys(disk).length, filesDiffering, fieldsDiffering: vsDisk },
  patchAfterNoEdit: [Object.keys(loads[0].patch), Object.keys(loads[1].patch)],
};
fs.mkdirSync(path.join(ROOT, "results"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "results", `${path.basename(dir)}.stability.json`), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
