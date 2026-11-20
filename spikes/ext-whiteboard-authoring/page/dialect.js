// Variant B: the "sketch" dialect. One file per element at elements/<id>.json, close to Excalidraw's element skeleton
// (convertToExcalidrawElements). The page expands it in memory, deterministically: ids from file names, seeds from a
// hash of the id, text measured by Excalidraw at load, bound arrows routed from their targets. It never writes the
// expansion back; `compactB` gives the dialect form of an element so a write is a patch of the fields a person changed.
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { routeEnds, center, r2, GAP } from "./geometry.js";

export const LABEL_SUFFIX = "#label";
const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);
const TYPES = new Set(["rectangle", "ellipse", "diamond", "text", "arrow", "line", "frame"]);

export function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2147483647 || 1;
}

// Defaults of the dialect (what an omitted field means). Kept equal to Excalidraw's UI defaults where they exist.
export const DEFAULTS = {
  strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid",
  roughness: 1, opacity: 100, angle: 0, groupIds: [], frameId: null, link: null, locked: false,
};
const roundDefault = (type) => (type === "rectangle" || type === "diamond" || type === "arrow" || type === "line" ? { type: type === "rectangle" ? 3 : 2 } : null);
const STYLE_KEYS = ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "angle", "groupIds", "frameId", "link", "locked"];
const LABEL_KEYS = ["text", "fontSize", "fontFamily", "textAlign", "verticalAlign", "strokeColor"];

const idOf = (path) => path.replace(/^elements\//, "").replace(/\.json$/, "");

export function parseFiles(files) {
  const out = [];
  const errors = [];
  for (const path of Object.keys(files).sort()) {
    if (!/^elements\/[^/]+\.json$/.test(path)) { errors.push({ path, error: "not an element path" }); continue; }
    let skel;
    try { skel = JSON.parse(files[path]); } catch (e) { errors.push({ path, error: "invalid JSON: " + e.message }); continue; }
    out.push({ path, id: idOf(path), skel });
  }
  return { parsed: out, errors };
}

export function expandB(files) {
  const { parsed, errors } = parseFiles(files);
  const items = [];
  for (const it of parsed) {
    const s = it.skel;
    if (!s || !TYPES.has(s.type)) { errors.push({ path: it.path, error: `unsupported type ${s && s.type}` }); continue; }
    if (s.id && s.id !== it.id) errors.push({ path: it.path, warning: `id field ${s.id} ignored; the file name is the id` });
    items.push(it);
  }
  items.sort((a, b) => (a.skel.z ?? 0) - (b.skel.z ?? 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const ids = new Set(items.map((i) => i.id));

  const base = (it) => {
    const s = it.skel;
    const o = { id: it.id, type: s.type, seed: hash32(it.id), versionNonce: hash32(it.id + "/n"), version: 1 };
    for (const k of STYLE_KEYS) if (s[k] !== undefined) o[k] = s[k];
    o.roundness = s.roundness !== undefined ? s.roundness : roundDefault(s.type);
    if (o.frameId && !ids.has(o.frameId)) { errors.push({ path: it.path, error: `frameId ${o.frameId} names no frame; dropped the membership` }); o.frameId = null; }
    return o;
  };
  const labelOf = (it, container) => {
    const l = it.skel.label;
    if (!l || typeof l.text !== "string" || !l.text) return undefined;
    const o = { id: it.id + LABEL_SUFFIX, seed: hash32(it.id + LABEL_SUFFIX), versionNonce: hash32(it.id + LABEL_SUFFIX + "/n") };
    for (const k of LABEL_KEYS) if (l[k] !== undefined) o[k] = l[k];
    o.groupIds = container.groupIds ?? [];
    o.frameId = container.frameId ?? null;
    return o;
  };

  // Phase 1: shapes, text and frames (labels are measured and containers grown here, by Excalidraw).
  const phase1 = [];
  for (const it of items) {
    const s = it.skel;
    if (s.type === "arrow" || s.type === "line") continue;
    const o = base(it);
    if (SHAPES.has(s.type)) {
      Object.assign(o, { x: s.x ?? 0, y: s.y ?? 0, width: s.width ?? 160, height: s.height ?? 80 });
      const lab = labelOf(it, o);
      if (lab) o.label = lab;
    } else if (s.type === "text") {
      Object.assign(o, { x: s.x ?? 0, y: s.y ?? 0, text: String(s.text ?? "") });
      for (const k of ["fontSize", "fontFamily", "textAlign", "verticalAlign"]) if (s[k] !== undefined) o[k] = s[k];
    } else if (s.type === "frame") {
      Object.assign(o, { x: s.x, y: s.y, width: s.width, height: s.height, name: s.name ?? null, children: [] });
    }
    phase1.push(o);
  }
  const els1 = convertToExcalidrawElements(phase1, { regenerateIds: false });
  const byId = new Map(els1.map((e) => [e.id, e]));
  // convertToExcalidrawElements reads a frame's geometry with `||`, so an explicit 0 is lost; restore what was written.
  for (const it of items) {
    if (it.skel.type !== "frame") continue;
    const f = byId.get(it.id);
    for (const k of ["x", "y", "width", "height"]) if (f && typeof it.skel[k] === "number") f[k] = it.skel[k];
  }

  // Phase 2: arrows and lines, routed from the final geometry of their targets.
  const phase2 = [];
  const bindings = [];
  for (const it of items) {
    const s = it.skel;
    if (s.type !== "arrow" && s.type !== "line") continue;
    const o = base(it);
    const startShape = s.type === "arrow" && s.start?.id ? byId.get(s.start.id) : null;
    const endShape = s.type === "arrow" && s.end?.id ? byId.get(s.end.id) : null;
    if (s.start?.id && !startShape) errors.push({ path: it.path, error: `start.id ${s.start.id} names no element; end left free` });
    if (s.end?.id && !endShape) errors.push({ path: it.path, error: `end.id ${s.end.id} names no element; end left free` });
    let abs;
    if (startShape && endShape) {
      const via = Array.isArray(s.via) ? s.via : [];
      abs = [center(startShape), ...via, center(endShape)];
    } else {
      const x = s.x ?? 0, y = s.y ?? 0;
      const pts = Array.isArray(s.points) && s.points.length >= 2 ? s.points : [[0, 0], [s.width ?? 100, s.height ?? 0]];
      abs = pts.map((p) => [x + p[0], y + p[1]]);
      if (startShape && !s.points) abs[0] = center(startShape);
      if (endShape && !s.points) abs[abs.length - 1] = center(endShape);
    }
    abs = routeEnds(abs, startShape, endShape, GAP);
    const [x0, y0] = abs[0];
    Object.assign(o, { x: x0, y: y0, points: abs.map((p) => [p[0] - x0, p[1] - y0]) });
    if (s.type === "arrow") {
      o.startArrowhead = s.startArrowhead !== undefined ? s.startArrowhead : null;
      o.endArrowhead = s.endArrowhead !== undefined ? s.endArrowhead : "arrow";
      const lab = labelOf(it, o);
      if (lab) o.label = lab;
      if (startShape) bindings.push([it.id, "startBinding", startShape.id, s.start.focus ?? 0]);
      if (endShape) bindings.push([it.id, "endBinding", endShape.id, s.end.focus ?? 0]);
    } else {
      o.startArrowhead = s.startArrowhead ?? null;
      o.endArrowhead = s.endArrowhead ?? null;
    }
    phase2.push(o);
  }
  const els2 = convertToExcalidrawElements(phase2, { regenerateIds: false });
  for (const e of els2) byId.set(e.id, e);
  for (const [arrowId, key, targetId, focus] of bindings) {
    const a = byId.get(arrowId), t = byId.get(targetId);
    a[key] = { elementId: targetId, focus, gap: GAP };
    const be = (t.boundElements || []).filter((b) => b.id !== arrowId);
    t.boundElements = [...be, { id: arrowId, type: "arrow" }];
  }

  // Frames with no geometry: the bounds of every member (shapes, text, and the points of lines and arrows) plus 20px.
  for (const it of items) {
    if (it.skel.type !== "frame") continue;
    const f = byId.get(it.id);
    if (f && [it.skel.x, it.skel.y, it.skel.width, it.skel.height].some((v) => typeof v !== "number")) {
      const members = [...byId.values()].filter((e) => e.frameId === it.id);
      if (members.length) {
        const pts = members.flatMap((m) => (m.points ? m.points.map((p) => [m.x + p[0], m.y + p[1]]) : [[m.x, m.y], [m.x + m.width, m.y + m.height]]));
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        Object.assign(f, { x: Math.min(...xs) - 20, y: Math.min(...ys) - 20, width: Math.max(...xs) - Math.min(...xs) + 40, height: Math.max(...ys) - Math.min(...ys) + 40 });
      }
    }
  }

  // Order: the files' order (z, then path), each label right after its container.
  const ordered = [];
  for (const it of items) {
    const e = byId.get(it.id);
    if (!e) { errors.push({ path: it.path, error: "dropped by expansion" }); continue; }
    ordered.push(e);
    const lab = byId.get(it.id + LABEL_SUFFIX);
    if (lab) ordered.push(lab);
  }
  for (const e of ordered) { e.updated = 1; e.version = 1; e.index = null; }
  const sources = new Map(items.map((it) => [it.id, it]));
  return { elements: ordered, errors, sources };
}

// The dialect form of a live element (plus its label), as the page would write it. Derived fields are never in it:
// ids, seeds, versions, order keys, measured text sizes, label positions, and the geometry of bound arrow ends.
export function compactB(el, map) {
  const o = { type: el.type };
  const def = { ...DEFAULTS, roundness: roundDefault(el.type) };
  const put = (k, v) => { if (JSON.stringify(v) !== JSON.stringify(def[k])) o[k] = v; };
  if (SHAPES.has(el.type) || el.type === "frame") Object.assign(o, { x: r2(el.x), y: r2(el.y), width: r2(el.width), height: r2(el.height) });
  if (el.type === "frame") o.name = el.name;
  if (el.type === "text") {
    Object.assign(o, { x: r2(el.x), y: r2(el.y), text: el.originalText });
    if (el.fontSize !== 20) o.fontSize = el.fontSize;
    if (el.fontFamily !== 5) o.fontFamily = el.fontFamily;
    if (el.textAlign !== "left") o.textAlign = el.textAlign;
  }
  if (el.type === "arrow" || el.type === "line") {
    const sb = el.type === "arrow" && el.startBinding, eb = el.type === "arrow" && el.endBinding;
    const abs = el.points.map((p) => [r2(el.x + p[0]), r2(el.y + p[1])]);
    if (sb) o.start = sb.focus ? { id: sb.elementId, focus: r2(sb.focus) } : { id: sb.elementId };
    if (eb) o.end = eb.focus ? { id: eb.elementId, focus: r2(eb.focus) } : { id: eb.elementId };
    if (sb && eb) { if (abs.length > 2) o.via = abs.slice(1, -1); }
    else Object.assign(o, { x: r2(el.x), y: r2(el.y), points: el.points.map((p) => [r2(p[0]), r2(p[1])]) });
    if (el.type === "arrow") { if (el.startArrowhead !== null) o.startArrowhead = el.startArrowhead; if (el.endArrowhead !== "arrow") o.endArrowhead = el.endArrowhead; }
    else { if (el.startArrowhead) o.startArrowhead = el.startArrowhead; if (el.endArrowhead) o.endArrowhead = el.endArrowhead; }
  }
  for (const k of STYLE_KEYS) put(k, el[k]);
  put("roundness", el.roundness);
  const labId = (el.boundElements || []).find((b) => b.type === "text")?.id;
  const lab = labId && map.get(labId);
  if (lab && !lab.isDeleted) {
    const l = { text: lab.originalText };
    if (lab.fontSize !== 20) l.fontSize = lab.fontSize;
    if (lab.fontFamily !== 5) l.fontFamily = lab.fontFamily;
    if (lab.textAlign !== "center") l.textAlign = lab.textAlign;
    if (lab.verticalAlign !== "middle") l.verticalAlign = lab.verticalAlign;
    if (lab.strokeColor !== el.strokeColor) l.strokeColor = lab.strokeColor;
    o.label = l;
  }
  return o;
}
