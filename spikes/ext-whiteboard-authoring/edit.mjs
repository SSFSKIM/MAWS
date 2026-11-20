// node edit.mjs <boardDir> "<label>" [mode]: a person's edits, driven through Excalidraw's own UI in headless Chromium
// (Q4). (1) Drag the shape labelled <label> 150px down; (2) on a fresh load, rename that label. For each, report the
// elements Excalidraw touched (version bumped) and the files the page would write under its patch rule. The move is
// then written to a copy of the board and reloaded, to see whether what the person saw survives the round trip.
import fs from "node:fs";
import path from "node:path";
import { ROOT, startServer, launch, openBoard, readBoard, savePng } from "./lib.mjs";

// Optional: DX/DY (scene px) of the drag, default 0/150.
const [dir, label, modeArg] = process.argv.slice(2);
const DX = Number(process.env.DX ?? 0), DY = Number(process.env.DY ?? 150);
const name = path.basename(dir);
const mode = modeArg || (name.startsWith("A-") ? "A-repair" : "B");
const { server, url } = await startServer();
const browser = await launch();

const findId = (page) => page.evaluate((label) => {
  const els = window.__wb.api.getSceneElements();
  const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const t = els.find((e) => e.type === "text" && e.containerId && norm(e.originalText) === norm(label));
  return t && t.containerId;
}, label);

const out = { board: dir, mode, label };
// (1) Move.
{
  const { context, page } = await openBoard(browser, url, dir, mode);
  const id = await findId(page);
  out.shape = id;
  const before = await page.evaluate((id) => { const e = window.__wb.api.getSceneElements().find((x) => x.id === id); return { x: e.x, y: e.y, bound: e.boundElements }; }, id);
  const v = await page.evaluate((id) => window.__wb.viewportOf(id), id);
  // Grab the shape off-centre, away from its label, and drag it down.
  const box = await page.evaluate((id) => { const e = window.__wb.api.getSceneElements().find((x) => x.id === id); return { w: e.width, h: e.height }; }, id);
  const gx = v.x - (box.w / 2 - 8) * v.zoom, gy = v.y;
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx + 5, gy + 5, { steps: 3 });
  await page.mouse.move(gx + DX * v.zoom, gy + DY * v.zoom, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const s = await page.evaluate(() => window.__wb.serialize());
  await page.evaluate(() => window.__wb.api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {} } }));
  await savePng(page, path.join(ROOT, "shots", `${name}.moved.png`));
  const after = await page.evaluate((id) => { const e = window.__wb.api.getSceneElements().find((x) => x.id === id); return { x: e.x, y: e.y }; }, id);
  out.move = { moved: { dx: Math.round(after.x - before.x), dy: Math.round(after.y - before.y) }, bound: before.bound, touched: s.touchedVersions, filesWritten: Object.keys(s.patch) };
  // Round trip: the files plus the page's write, reloaded.
  const copy = path.join("boards", "_roundtrip", `${name}-moved`);
  fs.rmSync(path.join(ROOT, copy), { recursive: true, force: true });
  fs.mkdirSync(path.join(ROOT, copy, "elements"), { recursive: true });
  const files = { ...readBoard(dir) };
  for (const [p, t] of Object.entries(s.patch)) { if (t === null) delete files[p]; else files[p] = t; }
  for (const [p, t] of Object.entries(files)) fs.writeFileSync(path.join(ROOT, copy, p), t);
  out.move.patch = s.patch;
  const seen = s.elements;
  await context.close();
  const r = await openBoard(browser, url, copy, mode);
  const reloaded = await r.page.evaluate(() => window.__wb.api.getSceneElements());
  await savePng(r.page, path.join(ROOT, "shots", `${name}.moved-reloaded.png`));
  await r.context.close();
  const absPts = (e) => (e.points ? e.points.map((p) => [e.x + p[0], e.y + p[1]]) : [[e.x, e.y], [e.x + e.width, e.y + e.height]]);
  const byId = new Map(reloaded.map((e) => [e.id, e]));
  const drift = [];
  const seenById = new Map(seen.map((e) => [e.id, e]));
  for (const e of seen) {
    // An arrow's label is drawn at the arrow's midpoint whatever its stored x, y say, so its stored position is not
    // what the person sees and is left out.
    if (e.type === "text" && e.containerId && seenById.get(e.containerId)?.type === "arrow") continue;
    const o = byId.get(e.id);
    if (!o) { drift.push({ id: e.id, missing: true }); continue; }
    const a = absPts(e), b = absPts(o);
    const d = a.length !== b.length ? Infinity : Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
    if (d > 0.5) drift.push({ id: e.id, px: Math.round(d * 10) / 10 });
  }
  out.move.roundTripDrift = drift;
}
// (2) Rename.
{
  const { context, page } = await openBoard(browser, url, dir, mode);
  const id = await findId(page);
  const v = await page.evaluate((id) => window.__wb.viewportOf(id), id);
  // In a group, the first double-click enters the group and the second edits the label, as for a person.
  await page.mouse.dblclick(v.x, v.y);
  if (!(await page.waitForSelector("textarea.excalidraw-wysiwyg", { timeout: 1000 }).catch(() => null))) {
    await page.mouse.dblclick(v.x, v.y);
    await page.waitForSelector("textarea.excalidraw-wysiwyg", { timeout: 5000 });
  }
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Renamed step");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const s = await page.evaluate(() => window.__wb.serialize());
  out.rename = { touched: s.touchedVersions, filesWritten: Object.keys(s.patch), patch: s.patch };
  await context.close();
}
await browser.close(); server.close();
fs.writeFileSync(path.join(ROOT, "results", `${name}.edit.json`), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, move: { ...out.move, patch: undefined }, rename: { ...out.rename, patch: undefined } }, null, 1));
