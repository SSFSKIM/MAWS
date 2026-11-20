// Variant A: raw Excalidraw elements, one file per element at elements/<id>.json. Two loaders:
// - loadA(files, {repair:false}): Excalidraw's own load of initialData (restore with repairBindings) and nothing else.
// - loadA(files, {repair:true}): that plus the repairs a Whiteboard page would make in memory only: re-measure and
//   re-centre bound text and grow its container to fit, make arrow bindings reciprocal, and re-route a bound arrow
//   end that does not touch its target.
import { restoreElements } from "@excalidraw/excalidraw";
import { parseFiles } from "./dialect.js";
import { exitPoint, outlineDistance, routeEnds, GAP } from "./geometry.js";

const PAD = 5;
export function innerBox(c) {
  // The area Excalidraw gives a container's text (getBoundTextMaxWidth/Height): a rectangle less padding, the
  // rectangle inscribed in an ellipse, half a diamond.
  if (c.type === "ellipse") { const w = c.width / Math.SQRT2 - PAD * 2, h = c.height / Math.SQRT2 - PAD * 2; return { x: c.x + (c.width - w) / 2, y: c.y + (c.height - h) / 2, w, h }; }
  if (c.type === "diamond") { const w = c.width / 2 - PAD * 2, h = c.height / 2 - PAD * 2; return { x: c.x + (c.width - w) / 2, y: c.y + (c.height - h) / 2, w, h }; }
  return { x: c.x + PAD, y: c.y + PAD, w: c.width - PAD * 2, h: c.height - PAD * 2 };
}
const grow = (type, dim) => (type === "ellipse" ? Math.round((dim + PAD * 2) * Math.SQRT2) : type === "diamond" ? 2 * (dim + PAD * 2) : dim + PAD * 2);

export function loadA(files, { repair }) {
  const { parsed, errors } = parseFiles(files);
  const raw = [];
  for (const it of parsed) {
    if (!it.skel || typeof it.skel !== "object") { errors.push({ path: it.path, error: "not an object" }); continue; }
    if (it.skel.id !== it.id) errors.push({ path: it.path, warning: `id ${it.skel.id} differs from the file name` });
    raw.push(it.skel);
  }
  // A file map has no order: the page orders by each element's `index` (byte order), then by path.
  const pathOf = new Map(parsed.map((p) => [p.skel, p.path]));
  raw.sort((a, b) => {
    const ia = typeof a.index === "string" ? a.index : null, ib = typeof b.index === "string" ? b.index : null;
    if (ia !== ib) { if (ia === null) return 1; if (ib === null) return -1; return ia < ib ? -1 : 1; }
    return pathOf.get(a) < pathOf.get(b) ? -1 : 1;
  });
  const srcIndex = raw.map((e) => e.index ?? null);
  const elements = restoreElements(raw, null, { repairBindings: true, refreshDimensions: repair });
  const kept = new Set(elements.map((e) => e.id));
  for (const it of parsed) if (it.skel && !kept.has(it.skel.id)) errors.push({ path: it.path, error: "dropped by Excalidraw's restore" });
  const srcById = new Map(raw.map((r, i) => [r.id, srcIndex[i]]));
  const indicesRewritten = elements.filter((e) => e.index !== srcById.get(e.id)).length;
  const repairs = [];
  if (repair) {
    const map = new Map(elements.map((e) => [e.id, e]));
    // Reciprocal arrow bindings.
    for (const a of elements) {
      if (a.type !== "arrow") continue;
      for (const key of ["startBinding", "endBinding"]) {
        const b = a[key];
        if (!b) continue;
        const t = map.get(b.elementId);
        if (!t) continue;
        if (!(t.boundElements || []).some((x) => x.id === a.id)) {
          t.boundElements = [...(t.boundElements || []), { id: a.id, type: "arrow" }];
          repairs.push(`${t.id}: added arrow ${a.id} to boundElements`);
        }
      }
    }
    for (const t of elements) {
      if (!t.boundElements) continue;
      const keep = t.boundElements.filter((x) => {
        if (x.type !== "arrow") return true;
        const a = map.get(x.id);
        return a && (a.startBinding?.elementId === t.id || a.endBinding?.elementId === t.id);
      });
      if (keep.length !== t.boundElements.length) { repairs.push(`${t.id}: dropped ${t.boundElements.length - keep.length} non-reciprocal arrow entries`); t.boundElements = keep; }
    }
    // Bound text: fit the container to it and centre it (refreshDimensions already re-measured and re-wrapped it).
    for (const t of elements) {
      if (t.type !== "text" || !t.containerId) continue;
      const c = map.get(t.containerId);
      if (!c || c.type === "arrow") continue;
      let ib = innerBox(c);
      if (t.height > ib.h + 0.5) { const h = grow(c.type, t.height); repairs.push(`${c.id}: height ${Math.round(c.height)} -> ${h} to fit its text`); c.y -= (h - c.height) / 2; c.height = h; }
      if (t.width > ib.w + 0.5) { const w = grow(c.type, t.width); repairs.push(`${c.id}: width ${Math.round(c.width)} -> ${w} to fit its text`); c.x -= (w - c.width) / 2; c.width = w; }
      ib = innerBox(c);
      const x = t.textAlign === "left" ? ib.x : t.textAlign === "right" ? ib.x + ib.w - t.width : ib.x + (ib.w - t.width) / 2;
      const y = t.verticalAlign === "top" ? ib.y : t.verticalAlign === "bottom" ? ib.y + ib.h - t.height : ib.y + (ib.h - t.height) / 2;
      if (Math.abs(x - t.x) > 1 || Math.abs(y - t.y) > 1) repairs.push(`${t.id}: moved into its container by ${Math.round(Math.hypot(x - t.x, y - t.y))}px`);
      t.x = x; t.y = y;
    }
    // Bound arrow ends that do not touch their target.
    for (const a of elements) {
      if (a.type !== "arrow") continue;
      const s = a.startBinding && map.get(a.startBinding.elementId), e = a.endBinding && map.get(a.endBinding.elementId);
      const abs = a.points.map((p) => [a.x + p[0], a.y + p[1]]);
      const off = (shape, p) => shape && Math.abs(outlineDistance(shape, p)) > GAP + 6;
      const badS = off(s, abs[0]), badE = off(e, abs[abs.length - 1]);
      if (!badS && !badE) continue;
      const routed = routeEnds(abs, badS ? s : null, badE ? e : null, GAP);
      const [x0, y0] = routed[0];
      a.x = x0; a.y = y0; a.points = routed.map((p) => [p[0] - x0, p[1] - y0]);
      const xs = a.points.map((p) => p[0]), ys = a.points.map((p) => p[1]);
      a.width = Math.max(...xs) - Math.min(...xs); a.height = Math.max(...ys) - Math.min(...ys);
      if (badS) a.startBinding = { ...a.startBinding, focus: 0, gap: GAP };
      if (badE) a.endBinding = { ...a.endBinding, focus: 0, gap: GAP };
      repairs.push(`${a.id}: re-routed ${[badS && "start", badE && "end"].filter(Boolean).join(" and ")}`);
    }
  }
  return { elements, errors, repairs, indicesRewritten };
}
