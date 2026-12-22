// A CPU profile's summary (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's attributed diagnostics;
// DL-12): self time by function name, highest first. Only a name that is a plain code word, or one of V8's own
// parenthesized labels, is kept; every other name (empty, or carrying spaces or punctuation a string could) is folded into
// `(anonymous)`, and no URL, path or line is kept, so a profile of a real program leaves nothing of what it ran on.
// A `.cpuprofile` is the DevTools protocol's Profile: nodes with call frames, then samples with their time deltas in µs.
interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string };
}
export interface CpuProfile {
  nodes: ProfileNode[];
  startTime: number;
  endTime: number;
  samples: number[];
  timeDeltas: number[];
}

const CODE_WORD = /^[A-Za-z_$][\w$]{0,79}$/;
const V8_LABEL = /^\((root|program|idle|garbage collector)\)$/;

export function profileSummary(profile: CpuProfile, top = 40): { ms: number; functions: { name: string; selfMs: number }[] } {
  const nameOf = new Map(profile.nodes.map((n) => [n.id, CODE_WORD.test(n.callFrame.functionName) || V8_LABEL.test(n.callFrame.functionName) ? n.callFrame.functionName : '(anonymous)']));
  const self = new Map<string, number>();
  // a sample's time is the delta to the next sample; the last one's is unknown, so it takes the profile's end
  let at = profile.startTime;
  profile.samples.forEach((id, i) => {
    at += profile.timeDeltas[i] ?? 0;
    const next = i + 1 < profile.samples.length ? at + (profile.timeDeltas[i + 1] ?? 0) : profile.endTime;
    const name = nameOf.get(id) ?? '(anonymous)';
    self.set(name, (self.get(name) ?? 0) + Math.max(0, next - at));
  });
  const functions = [...self].map(([name, us]) => ({ name, selfMs: Math.round(us / 1_000) })).sort((a, b) => b.selfMs - a.selfMs || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, top);
  return { ms: Math.round((profile.endTime - profile.startTime) / 1_000), functions };
}

// perf-under-load M12's Mac diagnostic (main's CPU over the idle window): the same self time, by function and the file it
// is in, kept only as the file name of a build output (a file of `out/main/` or its `chunks/`, `index-<hash>.js`) or a
// Node module (`node:internal/timers`): never a path, and any other file, however plain its name, is `(other)`. No URL
// (V8's own labels, native code) is null.
const BUILD_OUTPUT = /\/out\/main\/(?:chunks\/)?([\w.-]{1,80}\.(?:m?js|cjs))$/;
const NODE_MODULE = /^node:[\w/-]{1,80}$/;

function fileOf(url: string): string | null {
  if (url === '') return null;
  if (NODE_MODULE.test(url)) return url;
  const built = url.startsWith('file://') ? BUILD_OUTPUT.exec(url) : null;
  return built === null ? '(other)' : built[1]!;
}

export function selfTimeTop(profile: CpuProfile, top = 25): { ms: number; functions: { name: string; file: string | null; selfMs: number; share: number }[] } {
  const keyOf = new Map(profile.nodes.map((n) => [n.id, { name: CODE_WORD.test(n.callFrame.functionName) || V8_LABEL.test(n.callFrame.functionName) ? n.callFrame.functionName : '(anonymous)', file: fileOf(n.callFrame.url) }]));
  const self = new Map<string, { name: string; file: string | null; us: number }>();
  let at = profile.startTime;
  profile.samples.forEach((id, i) => {
    at += profile.timeDeltas[i] ?? 0;
    const next = i + 1 < profile.samples.length ? at + (profile.timeDeltas[i + 1] ?? 0) : profile.endTime;
    const key = keyOf.get(id) ?? { name: '(anonymous)', file: null };
    const slot = `${key.name}\u0000${key.file ?? ''}`;
    const entry = self.get(slot) ?? { ...key, us: 0 };
    entry.us += Math.max(0, next - at);
    self.set(slot, entry);
  });
  const totalUs = profile.endTime - profile.startTime;
  const order = (a: { name: string; file: string | null }, b: { name: string; file: string | null }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.file ?? '') < (b.file ?? '') ? -1 : 1);
  const functions = [...self.values()]
    .map((e) => ({ name: e.name, file: e.file, selfMs: Math.round(e.us / 1_000), share: totalUs > 0 ? Math.round((e.us / totalUs) * 1_000) / 1_000 : 0 }))
    .sort((a, b) => b.selfMs - a.selfMs || order(a, b))
    .slice(0, top);
  return { ms: Math.round(totalUs / 1_000), functions };
}
