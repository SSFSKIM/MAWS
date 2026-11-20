// The loader page: what the Whiteboard app's view does with a board's file map, plus hooks for judge.mjs.
import { createRoot } from "react-dom/client";
import { Excalidraw, restoreElements, exportToCanvas, sceneCoordsToViewportCoords, CaptureUpdateAction } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { expandB, compactB, parseFiles, LABEL_SUFFIX } from "./dialect.js";
import { loadA } from "./rawA.js";
import { runChecks } from "./checks.js";

const params = new URLSearchParams(location.search);
const board = params.get("board");
const mode = params.get("mode"); // A-raw | A-repair | B
const FAMILY = { 1: "Virgil", 2: "Helvetica", 3: "Cascadia", 5: "Excalifont", 6: "Nunito", 7: "Lilita One", 8: "Comic Shanns", 9: "Liberation Sans" };
const VOLATILE = new Set(["version", "versionNonce", "updated"]);

let resolveReady;
const wb = (window.__wb = { ready: new Promise((r) => (resolveReady = r)) });

async function loadFonts(files) {
  // Excalidraw registers its font faces when it mounts; wait for them, then load the faces the board's text needs, so
  // measurement at expansion is the same on every load (an unloaded face measures as the fallback font).
  for (let i = 0; i < 100 && ![...document.fonts].some((f) => f.family.replace(/"/g, "") === "Excalifont"); i++) await new Promise((r) => setTimeout(r, 50));
  const fams = new Set([5]);
  let chars = "ABCabc123";
  for (const t of Object.values(files)) {
    try {
      const o = JSON.parse(t);
      const walk = (x) => { if (x && typeof x === "object") { if (typeof x.fontFamily === "number") fams.add(x.fontFamily); if (typeof x.text === "string") chars += x.text; Object.values(x).forEach(walk); } };
      walk(o);
    } catch {}
  }
  await Promise.all([...fams].map((n) => FAMILY[n] && document.fonts.load(`20px "${FAMILY[n]}"`, chars).catch(() => {})));
  await document.fonts.ready;
}

function start(api) {
  (async () => {
    const res = await fetch(`/board?dir=${encodeURIComponent(board)}`);
    const { files } = await res.json();
    await loadFonts(files);
    let out;
    if (mode === "B") {
      const x = expandB(files);
      out = { elements: restoreElements(x.elements, null, { repairBindings: true }), errors: x.errors, repairs: [], sources: x.sources };
    } else {
      const x = loadA(files, { repair: mode === "A-repair" });
      const { parsed } = parseFiles(files);
      out = { elements: x.repairs ? x.elements : x.elements, errors: x.errors, repairs: x.repairs, indicesRewritten: x.indicesRewritten, sources: new Map(parsed.map((p) => [p.id, p])) };
    }
    api.updateScene({ elements: out.elements, captureUpdate: CaptureUpdateAction.NEVER });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    api.scrollToContent(undefined, { fitToContent: true, animate: false });
    await new Promise((r) => setTimeout(r, 200));
    const scene = api.getSceneElements();
    const baseline = structuredClone(scene);
    const fileCount = Object.keys(files).length;
    const fileIds = new Set([...out.sources.keys()]);
    const sceneFileIds = new Set(scene.filter((e) => !e.id.endsWith(LABEL_SUFFIX)).map((e) => e.id));
    const dropped = [...fileIds].filter((id) => !sceneFileIds.has(id));
    const extra = [...sceneFileIds].filter((id) => !fileIds.has(id));
    Object.assign(wb, { api, baseline, sources: out.sources, files });
    resolveReady({ mode, board, fileCount, sceneCount: scene.length, dropped, extra, errors: out.errors, repairs: out.repairs, indicesRewritten: out.indicesRewritten ?? null, checks: runChecks(scene) });
  })().catch((e) => resolveReady({ fatal: String(e && e.stack || e) }));
}

// The form of an element that a write compares: the dialect form for B, the element less volatile fields for A.
function formOf(el, map) {
  if (mode === "B") return compactB(el, map);
  const o = {};
  for (const [k, v] of Object.entries(el)) if (!VOLATILE.has(k)) o[k] = v;
  return o;
}
const units = (els) => els.filter((e) => !(mode === "B" && e.id.endsWith(LABEL_SUFFIX)));

wb.serialize = () => {
  const cur = wb.api.getSceneElementsIncludingDeleted();
  const curMap = new Map(cur.map((e) => [e.id, e]));
  const baseMap = new Map(wb.baseline.map((e) => [e.id, e]));
  const naive = {};
  for (const e of units(cur)) if (!e.isDeleted) naive[`elements/${e.id}.json`] = JSON.stringify(mode === "B" ? compactB(e, curMap) : e, null, 2);
  // The page's write: a file changes only when its element's form differs from the form it had at load, and the
  // change is a patch of the differing fields onto the file's own text, so a repair made at load is never written.
  const patch = {};
  const touchedVersions = [];
  for (const e of units(cur)) {
    const b = baseMap.get(e.id);
    if (b && e.version !== b.version) touchedVersions.push(e.id);
    const path = `elements/${e.id}.json`;
    if (!b) { if (!e.isDeleted) patch[path] = JSON.stringify(formOf(e, curMap), null, 2); continue; }
    if (e.isDeleted) { if (!b.isDeleted) patch[path] = null; continue; }
    const fc = formOf(e, curMap), fb = formOf(b, baseMap);
    const keys = new Set([...Object.keys(fc), ...Object.keys(fb)]);
    const changed = [...keys].filter((k) => JSON.stringify(fc[k]) !== JSON.stringify(fb[k]));
    if (!changed.length) continue;
    const src = structuredClone(wb.sources.get(e.id)?.skel ?? {});
    for (const k of changed) { if (fc[k] === undefined) delete src[k]; else src[k] = fc[k]; }
    patch[path] = JSON.stringify(src, null, 2);
  }
  // Labels in B change their container's file; report touched label elements too.
  for (const e of cur) if (mode === "B" && e.id.endsWith(LABEL_SUFFIX) && baseMap.get(e.id) && baseMap.get(e.id).version !== e.version) touchedVersions.push(e.id);
  return { naive, patch, touchedVersions, elements: cur.filter((e) => !e.isDeleted) };
};

wb.viewportOf = (id) => {
  const e = wb.api.getSceneElements().find((x) => x.id === id);
  const st = wb.api.getAppState();
  const c = sceneCoordsToViewportCoords({ sceneX: e.x + e.width / 2, sceneY: e.y + e.height / 2 }, st);
  return { x: c.x, y: c.y, zoom: st.zoom.value };
};
wb.checks = () => runChecks(wb.api.getSceneElements());

wb.exportPng = async () => {
  const elements = wb.api.getSceneElements();
  const canvas = await exportToCanvas({
    elements,
    appState: { ...wb.api.getAppState(), exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false },
    files: wb.api.getFiles(),
    exportPadding: 24,
    getDimensions: (w, h) => { const s = Math.min(2, 2400 / Math.max(w, h)); return { width: Math.round(w * s), height: Math.round(h * s), scale: s }; },
  });
  return canvas.toDataURL("image/png");
};

createRoot(document.getElementById("root")).render(
  <div style={{ height: "100vh" }}>
    <Excalidraw excalidrawAPI={(api) => { if (!wb.api) { wb.api = api; start(api); } }} />
  </div>
);
