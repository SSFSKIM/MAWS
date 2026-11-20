// Arrow routing shared by the B dialect's expansion and the A loader's repair: a bound end sits on the target's
// outline, offset by `gap`, on the line from the target's centre toward the adjacent point of the arrow. This is the
// geometry Excalidraw itself keeps for a binding with focus 0 (updateBoundPoint aims at the centre), so a person's
// later move of the target reroutes the arrow the same way.
export const GAP = 5;

export const center = (e) => [e.x + e.width / 2, e.y + e.height / 2];

// The point where the ray from the shape's centre toward `toward` leaves the shape's outline grown by `gap`.
export function exitPoint(shape, toward, gap = GAP) {
  const [cx, cy] = center(shape);
  let dx = toward[0] - cx;
  let dy = toward[1] - cy;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) dx = 1;
  const a = shape.width / 2;
  const b = shape.height / 2;
  let t;
  if (shape.type === "ellipse") {
    const rx = a + gap, ry = b + gap;
    t = 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2);
  } else if (shape.type === "diamond") {
    const k = 1 + (gap * Math.sqrt(a * a + b * b)) / Math.max(1e-9, a * b);
    t = 1 / (Math.abs(dx) / (a * k) + Math.abs(dy) / (b * k));
  } else {
    const tx = Math.abs(dx) < 1e-9 ? Infinity : (a + gap) / Math.abs(dx);
    const ty = Math.abs(dy) < 1e-9 ? Infinity : (b + gap) / Math.abs(dy);
    t = Math.min(tx, ty);
  }
  return [cx + dx * t, cy + dy * t];
}

// Distance from a point to the shape's outline (0 on it, positive outside, negative inside). Rectangles (and text and
// frames) by true Euclidean distance; ellipses and diamonds along the ray from the centre.
export function outlineDistance(shape, p) {
  if (shape.type !== "ellipse" && shape.type !== "diamond") {
    const x1 = shape.x, y1 = shape.y, x2 = shape.x + shape.width, y2 = shape.y + shape.height;
    const dx = Math.max(x1 - p[0], 0, p[0] - x2), dy = Math.max(y1 - p[1], 0, p[1] - y2);
    if (dx || dy) return Math.hypot(dx, dy);
    return -Math.min(p[0] - x1, x2 - p[0], p[1] - y1, y2 - p[1]);
  }
  const [cx, cy] = center(shape);
  const onOutline = exitPoint(shape, p, 0);
  const dOut = Math.hypot(onOutline[0] - cx, onOutline[1] - cy);
  const dP = Math.hypot(p[0] - cx, p[1] - cy);
  return dP - dOut;
}

// Route a polyline: `pts` absolute; replace bound ends by exit points toward their neighbours.
export function routeEnds(pts, startShape, endShape, gap = GAP) {
  const out = pts.map((p) => [p[0], p[1]]);
  const n = out.length;
  if (startShape) {
    const adj = n > 2 ? out[1] : endShape ? center(endShape) : out[n - 1];
    out[0] = exitPoint(startShape, adj, gap);
  }
  if (endShape) {
    const adj = n > 2 ? out[n - 2] : out[0];
    out[n - 1] = exitPoint(endShape, adj, gap);
  }
  return out;
}

export const r2 = (v) => Math.round(v * 100) / 100;
