// Structural checks after load, on the elements Excalidraw holds. Each finding names the elements it is about.
import { outlineDistance } from "./geometry.js";
import { innerBox } from "./rawA.js";

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);
const box = (e) => ({ x1: e.x, y1: e.y, x2: e.x + e.width, y2: e.y + e.height });
const inter = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
const contains = (a, b, tol = 1) => b.x1 >= a.x1 - tol && b.y1 >= a.y1 - tol && b.x2 <= a.x2 + tol && b.y2 <= a.y2 + tol;
// What is drawn, not what the element claims: Excalidraw draws `text` line by line from (x, y), aligned within the
// stored width, so a stale width or height (an author's estimate) is measured here with the loaded font.
const FAMILY = { 1: "Virgil", 2: "Helvetica", 3: "Cascadia", 5: "Excalifont", 6: "Nunito", 7: "Lilita One", 8: "Comic Shanns", 9: "Liberation Sans" };
const ctx = document.createElement("canvas").getContext("2d");
export function drawnBox(t) {
  ctx.font = `${t.fontSize}px "${FAMILY[t.fontFamily] || "Excalifont"}"`;
  const lines = String(t.text).split("\n");
  const mw = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const mh = lines.length * t.fontSize * (t.lineHeight || 1.25);
  const x1 = t.textAlign === "center" ? t.x + t.width / 2 - mw / 2 : t.textAlign === "right" ? t.x + t.width - mw : t.x;
  return { x1, y1: t.y, x2: x1 + mw, y2: t.y + mh };
}
const tbox = (e) => (e.type === "text" ? drawnBox(e) : box(e));
const absPts = (a) => a.points.map((p) => [a.x + p[0], a.y + p[1]]);

function segHitsBox(p, q, b) {
  // Liang-Barsky: does segment pq pass through the interior of b (shrunk by 3px)?
  const s = { x1: b.x1 + 3, y1: b.y1 + 3, x2: b.x2 - 3, y2: b.y2 - 3 };
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [pp, qq] of [[-dx, p[0] - s.x1], [dx, s.x2 - p[0]], [-dy, p[1] - s.y1], [dy, s.y2 - p[1]]]) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const r = qq / pp;
    if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 1e-6;
}

export function runChecks(all) {
  const els = all.filter((e) => !e.isDeleted);
  const map = new Map(els.map((e) => [e.id, e]));
  const f = { textOverflow: [], textOverlap: [], freeTextAcrossShape: [], shapeOverlap: [], arrowUnbound: [], bindingNotReciprocal: [], arrowEndDetached: [], arrowThroughShape: [], arrowLabelOff: [], frameClipped: [], orderHidesElement: [], indexInvalid: [] };
  // Text inside its container.
  for (const t of els) {
    if (t.type !== "text" || !t.containerId) continue;
    const c = map.get(t.containerId);
    if (!c) { f.textOverflow.push(`${t.id}: container ${t.containerId} missing`); continue; }
    if (c.type === "arrow") continue;
    const ib = innerBox(c);
    const d = drawnBox(t);
    const over = Math.max(ib.x - d.x1, ib.y - d.y1, d.x2 - (ib.x + ib.w), d.y2 - (ib.y + ib.h));
    if (over > 2) f.textOverflow.push(`${t.id} "${t.text.slice(0, 24)}" spills ${Math.round(over)}px out of ${c.id}`);
  }
  // Text on text.
  const texts = els.filter((e) => e.type === "text");
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = inter(tbox(texts[i]), tbox(texts[j]));
    if (a > 4) f.textOverlap.push(`${texts[i].id} / ${texts[j].id} overlap ${Math.round(a)}px²`);
  }
  const shapes = els.filter((e) => SHAPES.has(e.type));
  // Free text that straddles a shape's edge.
  for (const t of texts) {
    if (t.containerId) continue;
    for (const s of shapes) {
      const a = inter(tbox(t), box(s));
      if (a > 4 && !contains(box(s), tbox(t), 2)) f.freeTextAcrossShape.push(`${t.id} "${t.text.slice(0, 20)}" crosses the edge of ${s.id}`);
    }
  }
  // Shapes that partly overlap (one inside the other is a grouping box and fine).
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    const A = box(shapes[i]), B = box(shapes[j]);
    if (inter(A, B) > 4 && !contains(A, B) && !contains(B, A)) f.shapeOverlap.push(`${shapes[i].id} / ${shapes[j].id}`);
  }
  // Arrows.
  for (const a of els) {
    if (a.type !== "arrow") continue;
    const pts = absPts(a);
    const ends = [["start", a.startBinding, pts[0]], ["end", a.endBinding, pts[pts.length - 1]]];
    const unb = ends.filter(([, b]) => !b).map(([n]) => n);
    if (unb.length) f.arrowUnbound.push(`${a.id}: ${unb.join("+")} unbound`);
    for (const [n, b, p] of ends) {
      if (!b) continue;
      const t = map.get(b.elementId);
      if (!t) { f.bindingNotReciprocal.push(`${a.id}.${n} -> missing ${b.elementId}`); continue; }
      if (!(t.boundElements || []).some((x) => x.id === a.id)) f.bindingNotReciprocal.push(`${a.id}.${n} -> ${t.id} lacks the arrow in boundElements`);
      const d = outlineDistance(t, p);
      if (d > 14 || d < -4) f.arrowEndDetached.push(`${a.id}.${n} is ${Math.round(d)}px from ${t.id}'s outline`);
    }
    const bound = new Set([a.startBinding?.elementId, a.endBinding?.elementId].filter(Boolean));
    for (const s of shapes) {
      if (bound.has(s.id)) continue;
      const B = box(s);
      // A box that holds both ends is a group background, not an obstacle.
      if (contains(B, { x1: Math.min(pts[0][0], pts.at(-1)[0]), y1: Math.min(pts[0][1], pts.at(-1)[1]), x2: Math.max(pts[0][0], pts.at(-1)[0]), y2: Math.max(pts[0][1], pts.at(-1)[1]) })) continue;
      if ([...bound].some((id) => map.get(id) && contains(B, box(map.get(id))))) continue;
      for (let i = 0; i + 1 < pts.length; i++) if (segHitsBox(pts[i], pts[i + 1], B)) { f.arrowThroughShape.push(`${a.id} crosses ${s.id}`); break; }
    }
  }
  for (const t of texts) {
    if (!t.containerId) continue;
    const a = map.get(t.containerId);
    if (!a || a.type !== "arrow") continue;
    const pts = absPts(a);
    const tb = tbox(t); const cx = (tb.x1 + tb.x2) / 2, cy = (tb.y1 + tb.y2) / 2;
    let best = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      const L = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 || 1;
      const u = Math.max(0, Math.min(1, ((cx - p[0]) * (q[0] - p[0]) + (cy - p[1]) * (q[1] - p[1])) / L));
      best = Math.min(best, Math.hypot(cx - p[0] - u * (q[0] - p[0]), cy - p[1] - u * (q[1] - p[1])));
    }
    if (best > (pts.length > 2 ? 24 : 12)) f.arrowLabelOff.push(`${t.id} sits ${Math.round(best)}px off its arrow ${a.id}`);
    for (const s of shapes) if (inter(tbox(t), box(s)) > 4 && !contains(box(s), tbox(t))) f.arrowLabelOff.push(`${t.id} label overlaps ${s.id}`);
  }
  // Frames clip their members to their box.
  for (const e of els) {
    if (!e.frameId) continue;
    const fr = map.get(e.frameId);
    if (!fr) { f.frameClipped.push(`${e.id}: frame ${e.frameId} missing`); continue; }
    const b = e.type === "text" ? tbox(e) : e.type === "arrow" || e.type === "line" ? (() => { const p = absPts(e); return { x1: Math.min(...p.map((q) => q[0])), y1: Math.min(...p.map((q) => q[1])), x2: Math.max(...p.map((q) => q[0])), y2: Math.max(...p.map((q) => q[1])) }; })() : box(e);
    if (!contains(box(fr), b, 1)) f.frameClipped.push(`${e.id} is clipped by frame ${fr.id}`);
  }
  // A filled shape drawn after something it covers hides it.
  const order = new Map(els.map((e, i) => [e.id, i]));
  for (const s of shapes) {
    if (s.backgroundColor === "transparent" || s.opacity < 50) continue;
    for (const e of els) {
      if (e === s || e.containerId === s.id || order.get(e.id) > order.get(s.id)) continue;
      if (e.type === "arrow" || e.type === "line") continue;
      if (contains(box(s), box(e), 0)) f.orderHidesElement.push(`${s.id} (filled) is drawn over ${e.id}`);
    }
  }
  for (let i = 1; i < els.length; i++) if (!(els[i - 1].index < els[i].index)) f.indexInvalid.push(`${els[i - 1].id} !< ${els[i].id}`);
  const counts = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.length]));
  return { counts, findings: f, elementCount: els.length };
}
