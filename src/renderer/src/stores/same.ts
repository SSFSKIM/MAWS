// Whether two values parsed from the wire say the same thing (perf-under-load M7, board 951): plain objects, arrays and
// primitives compared all the way down, the keys named in `except` left out at the top level. A store that receives the
// same content again (a digest republished with its revision raised, a status whose event seq alone moved, a board read
// that found nothing new) keeps the value it holds, so no reader of it renders again.
export function sameValue(a: unknown, b: unknown, except?: ReadonlySet<string>): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x).filter((key) => !except?.has(key) && x[key] !== undefined);
  const other = Object.keys(y).filter((key) => !except?.has(key) && y[key] !== undefined);
  return keys.length === other.length && keys.every((key) => key in y && sameValue(x[key], y[key]));
}
