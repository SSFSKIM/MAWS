import { attempts, type Cell } from './scenarios.ts';
import { requireEvidence, type Attempt } from './evidence.ts';

const noise = 20;
const small = 100;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const rank = (values: number[], p = 95) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p / 100) - 1];
export const stats = (values: number[]) => ({
  n: values.length, p50: rank(values, 50), p95: rank(values), worst: Math.max(...values),
});
const blocks = (values: number[], reduce: (xs: number[]) => number) =>
  [reduce(values.slice(0, attempts / 2)), reduce(values.slice(attempts / 2))];
const target: Record<string, number> = {
  recent: 100, warm: 100, cold: 300, attention: 250, coverage: 2000, feedback: 100, receipt: 100, controllable: 1000,
};
const plusRTT = new Set(['cold', 'attention', 'receipt']);

export function totals(names: string[]) {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}

export function diagnostics(series: Attempt[], side: 'host' | 'elapsed', exclude: string[] = []) {
  const keys = new Set(series.flatMap(t => Object.keys(t[side])));
  return Object.fromEntries([...keys].filter(key => !exclude.includes(key)).map(key =>
    [key, stats(series.flatMap(t => t[side][key] ?? []))]));
}

const interventions = (t: Attempt) => sum(Object.values(t.interventions));
const rate = (series?: Attempt[]) => series ? sum(series.map(interventions)) / series.length : null;

interface Controls {
  local?: Attempt[]; // always the PRE-change local run for computing avoidable cost
  currentLocal?: Attempt[];
  quiet?: Attempt[]; // this build, on the same path
  before?: Attempt[];
  unsupportedBefore?: boolean;
}

export function score(cell: Cell, run: Attempt[], controls: Controls) {
  const { local, currentLocal = local, quiet, before, unsupportedBefore } = controls;
  for (const series of [run, local, currentLocal, quiet, before]) {
    requireEvidence(!series || series.length === cell.count, 'incomplete batch');
  }
  const misses = new Set<string>();
  const gaps = new Set<string>();
  const remote = cell.path.includes('/');
  const reference = before ?? run;
  const failures = totals(run.filter(t => t.outcome !== 'ok').map(t => t.outcome));
  if (Object.keys(failures).length) misses.add('reliability');
  const violations = totals(run.flatMap(t => t.violations));
  for (const name of Object.keys(violations)) misses.add(name);
  if (run.some(t => t.interventions.clicks || t.interventions.retypes)) misses.add('manual-recovery');
  const clean = (series?: Attempt[]) => series?.every(t => t.outcome === 'ok' && !t.violations.length);
  const priced = remote && !unsupportedBefore && clean(local) && !local?.some(t => t.repeated > 0);
  if (remote && !unsupportedBefore && !priced) gaps.add('local');
  if (before && before.some((t, i) => Object.entries(t.hops).some(([key, value]) => {
    const observed = run[i].hops[key as keyof Attempt['hops']];
    return (value === 'standin') !== (observed === 'standin');
  }))) gaps.add('fidelity');
  if (cell.scene.quiet && !clean(quiet)) gaps.add('quiet');
  if (before && remote && Math.abs(rank(run.map(t => t.rtt), 50) - rank(before.map(t => t.rtt), 50)) > noise) gaps.add('route-drift');

  const burden = reference.map(interventions);
  const bad = blocks(burden, sum).every(n => n > 0);
  if (before && sum(run.map(interventions)) * (bad ? 10 : 1) > sum(burden)) misses.add('interventions');
  const polish = {
    rate: rate(run), localRate: rate(currentLocal), beforeRate: rate(before), bad,
    counts: Object.fromEntries(Object.keys(run[0].interventions).map(name =>
      [name, sum(run.map(t => t.interventions[name as keyof Attempt['interventions']]))])),
  };

  const names = cell.count === attempts ? [...cell.scene.marks] : [];
  if ('launchContent' in run[0].elapsed) names.push('launchContent');
  const metrics = Object.fromEntries(names.map(name => {
    const times = run.map(t => t.elapsed[name]);
    const total = stats(times);
    const baseline = reference.map(t => t.elapsed[name]);
    const before95 = rank(baseline);
    const alarms = (reason: string) => misses.add(name + ':' + reason);
    if (cell.path.endsWith('/quick') && name in target) {
      // Paired differences: never add the tail of the slowest pings to the tail of the fastest actions.
      const adjusted = times.map((ms, i) => ms - (plusRTT.has(name) ? Math.min(reference[i].rtt, run[i].rtt) : 0));
      if (rank(adjusted) > target[name]) alarms('target');
    }
    if (quiet && cell.path.endsWith('/quick') && total.p95 > rank(quiet.map(t => t.elapsed[name])) + 100) alarms('bulk');
    if (before && total.p95 > before95 + noise) alarms('regression');

    // Fixed floor, not observed traffic. On local-only paints no transit is unavoidable.
    const noTransit = ['feedback', 'warm', 'recent', 'window', 'launchContent', 'queued', 'draft'].includes(name);
    const floor = (i: number) => {
      const transit = noTransit ? 0 : reference[i].rtt +
        (name === 'receipt' ? 0 : Math.ceil(cell.scene.bytes * 8 / (cell.path.endsWith('quick') ? 100_000 : 10_000)));
      return local![i].elapsed[name] + transit;
    };
    const excess = (values: number[]) => values.map((value, i) => Math.max(0, value - floor(i)));
    const base = priced ? excess(baseline) : [];
    const repeats = priced ? blocks(base, rank) : [];
    const slow = priced && repeats.every(ms => ms > small);
    if (priced && !slow && repeats.some(ms => ms > small + noise)) gaps.add(name + ':unstable');
    const excess95 = priced ? rank(excess(times)) : null;
    const beforeExcess95 = priced ? rank(base) : null;
    if (before && slow && excess95! * 10 > beforeExcess95!) alarms('10x');
    return [name, { ...total, before95: before ? before95 : null, excess95, beforeExcess95, repeats, slow }];
  }));

  return {
    key: cell.key, failures, violations, polish, metrics, misses: [...misses], gaps: [...gaps],
    host: diagnostics(run, 'host'), progress: diagnostics(run, 'elapsed', names),
    rtt: stats(run.map(t => t.rtt)), reads: stats(run.map(t => t.reads)), repeated: stats(run.map(t => t.repeated)),
    wireBytes: stats(run.map(t => t.wireBytes)),
    hops: Object.fromEntries(Object.keys(run[0].hops).map(name =>
      [name, totals(run.map(t => t.hops[name as keyof Attempt['hops']]))])),
  };
}
