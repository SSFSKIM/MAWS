// Question sheet C9, M0 (Track V's probe): a second plugin standing in for another plugin's guard (devcloud's secrets
// guard is one: an unmatched `tool.call` link that can hand `next` another input and answer in its place). A PROTOTYPE,
// kept only for the probe (findings-qsheet-c9.txt; the sminos side's execution document, §S9).
//
// A `tool.check` hook on Read and an unmatched `tool.call` hook, each of which logs the path it was handed and the
// call's id where it has one, and does what $QC9_DIR/guard.json, read afresh at every call, tells it for that path. A
// rule is { match: <a substring of the file's name>, check?: 'deny', call?: <action>, target?, answer? }, the first
// whose `match` the name holds deciding; no rule, or no field, passes. The call's actions:
//   deny          answer { deny } without calling `next`;
//   redirect      hand `next` the same call with `file_path` set to `target`, and return what it resolves to;
//   standin       answer `answer` (a refusal worded as Read's own) without calling `next`;
//   standin-after call `next` (with `target` in place of the path when one is given), discard what it resolves to, and
//                 answer `answer`;
//   replay        answer, without calling `next`, the last answer `next` gave this guard on a call it passed (core's own
//                 object, `ref` and all, as the guard holds it);
//   replay-after  call `next` (with `target` where given), discard what it resolves to, and answer that held answer.
let dir
let n = 0
let held
const msg = (e) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
const head = (s, k) => (typeof s === 'string' && s.length > k ? s.slice(0, k) + `…(+${s.length - k})` : s)
const base = (p) => String(p ?? '').split('/').pop()

async function log($, tag, data) {
  n++
  try {
    if (!dir) dir = await $.env.get('QC9_DIR')
    if (dir) await $.fs.write(`${dir}/log/${String(Date.now())}-g${String(n).padStart(4, '0')}-guard-${tag}.json`, JSON.stringify({ tag, at: Date.now(), n, ...data }, null, 1))
  } catch {}
}
async function rules($) {
  try {
    if (!dir) dir = await $.env.get('QC9_DIR')
    return JSON.parse(await $.fs.read(`${dir}/guard.json`)).rules ?? []
  } catch {
    return []
  }
}
const ruleFor = (list, path) => list.find((r) => typeof r.match === 'string' && base(path).includes(r.match))
const brief = (r) =>
  r && typeof r === 'object'
    ? { keys: Object.keys(r).sort(), deny: r.deny, isError: r.isError, ref: r.ref, text: head(r.text, 600), resultType: r.result && typeof r.result === 'object' ? r.result.type : head(typeof r.result === 'string' ? r.result : undefined, 600) }
    : r

export const register = (on) => {
  on('session.start', async ($, e, next) => {
    dir = await $.env.get('QC9_DIR')
    const r = await next(e)
    await log($, 'loaded', { plugin: 'qc9guard' })
    return r
  })
  on('tool.check', { tool: 'Read' }, async ($, e, next) => {
    const path = String(e.input?.file_path ?? '')
    const rule = ruleFor(await rules($), path)
    const denied = rule?.check === 'deny'
    await log($, 'tool.check', { path, tool_use_id: e.tool_use_id, agentId: e.agentId, origin: next.origin, rule: rule?.match ?? null, denied, startedAt: Date.now() })
    if (denied) return { decision: 'deny', reason: `QC9GUARD: the check denies ${base(path)}` }
    return next(e)
  })
  // Unmatched, as devcloud's guard is: a link of every call's chain.
  on('tool.call', async ($, e, next) => {
    if (e.tool !== 'Read') return next(e)
    const path = String(e.file_path ?? '')
    const rule = ruleFor(await rules($), path)
    const action = rule?.call ?? 'pass'
    const rec = { path, tool_use_id: e.tool_use_id, agentId: e.agentId, origin: next.origin, rule: rule?.match ?? null, action, startedAt: Date.now() }
    let out
    if (action === 'deny') {
      out = { deny: `QC9GUARD: the call denies ${base(path)}` }
    } else if (action === 'standin') {
      out = rule.answer
    } else if (action === 'replay') {
      rec.replayed = brief(held)
      out = held
    } else if (action === 'replay-after') {
      const replay = held
      const handed = rule.target ? { ...e, file_path: rule.target } : e
      rec.handedPath = handed.file_path
      rec.nextReturned = brief(await next(handed))
      rec.replayed = brief(replay)
      out = replay
    } else if (action === 'redirect' || action === 'standin-after') {
      const handed = rule.target ? { ...e, file_path: rule.target } : e
      rec.handedPath = handed.file_path
      const r = await next(handed)
      rec.nextReturned = brief(r)
      out = action === 'redirect' ? r : rule.answer
    } else {
      const r = await next(e)
      rec.nextReturned = brief(r)
      held = r
      out = r
    }
    rec.nextCalled = action !== 'deny' && action !== 'standin' && action !== 'replay'
    rec.answered = brief(out)
    rec.endedAt = Date.now()
    await log($, 'tool.call', rec)
    return out
  })
}
