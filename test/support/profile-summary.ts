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
