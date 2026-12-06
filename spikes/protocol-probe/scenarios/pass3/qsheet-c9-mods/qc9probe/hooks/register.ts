// Question sheet C9, M0 (Track V's probe): a PROTOTYPE of what the sheet's module could observe, kept only for the
// probe. Nothing of it is promoted; M4 writes the module's change from the findings (findings-qsheet-c9.txt).
// The sminos side's execution document, §S9 (doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md).
//
// It stands where the sheet's module stands: inside its own tool's dispatch (the model calls mcp__qc9probe__ask, as it
// calls mcp__sminos__AskUserQuestion), it makes a Read check or a Read call on command, one command an act, and logs
// everything it can observe of it:
//   - `$.tool.check`'s and `$.tool.call`'s answers whole (every key; text and refusal whole; a body by its length);
//   - from a `tool.call` hook of its own on Read: whether it was dispatched for a call this plugin raised, its
//     arguments, `next.origin` (who raised the dispatch), `next.trace` (every link beneath, the engine's last, with
//     what each received and returned) and what `next` returned; the same of a `tool.check` hook of its own;
//   - `$.fs.stat(path, { resolve: true })` for a link;
//   - what it can read of the session's directories ($.session.cwd(), root(), the settings' permissions, and a
//     DirectoryAdded or CwdChanged event as it comes).
// A call may carry a `tool_use_id` of the act's own (the nonce), to learn whether a caller can tag its call.
// Each observation is one JSON file under $QC9_DIR/log/ (written with $.fs.write), and the act's own record under
// $QC9_DIR/res/ when the act came from a command file. Commands: the model's call of the tool (inside the dispatch, as
// the sheet captures), or a file dropped in $QC9_DIR/cmd/ that a timer picks up (outside any dispatch).
const TOOL = 'mcp__qc9probe__ask'
let dir
let n = 0
const seen = new Set()

const msg = (e) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
const head = (s, k) => (typeof s === 'string' && s.length > k ? s.slice(0, k) + `…(+${s.length - k})` : s)

// FNV-1a over a value's JSON: two answers are compared by it where the shape keeps only part of a body.
function hashOf(v) {
  let s
  try {
    s = JSON.stringify(v) ?? 'undefined'
  } catch (error) {
    s = 'unserializable ' + msg(error)
  }
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${h.toString(16).padStart(8, '0')}:${s.length}`
}

async function log($, tag, data) {
  n++
  const rec = { tag, at: Date.now(), n, ...data }
  try {
    if (dir) await $.fs.write(`${dir}/log/${String(Date.now())}-p${String(n).padStart(4, '0')}-${tag}.json`, JSON.stringify(rec, null, 1))
  } catch (error) {
    $.ui.log(`QC9 log failed ${msg(error)}`, { to: 'debug' })
  }
  $.ui.log(`QC9 ${tag} ${JSON.stringify(data).slice(0, 600)}`, { to: 'debug' })
}

// What a Read answer is, every key kept: text and refusals whole up to 4,000 characters, a body by its length.
function shapeOf(r) {
  if (r === undefined || r === null) return r
  if (typeof r !== 'object') return { scalar: head(String(r), 2000) }
  const out = { keys: Object.keys(r).sort(), hash: hashOf(r) }
  for (const k of ['deny', 'isError', 'isReadOnly', 'ref', 'decision', 'reason', 'rule']) if (r[k] !== undefined) out[k] = typeof r[k] === 'string' ? head(r[k], 4000) : r[k]
  if (typeof r.text === 'string') out.text = head(r.text, 4000), (out.textLength = r.text.length)
  if (r.context !== undefined) out.context = r.context
  const res = r.result
  if (typeof res === 'string') out.result = head(res, 4000)
  else if (res && typeof res === 'object') {
    out.resultType = res.type
    out.resultKeys = Object.keys(res).sort()
    const f = res.file
    if (f && typeof f === 'object') {
      out.fileKeys = Object.keys(f).sort()
      for (const k of ['filePath', 'numLines', 'startLine', 'totalLines', 'type', 'originalSize', 'dimensions']) if (f[k] !== undefined) out['file.' + k] = f[k]
      if (typeof f.content === 'string') out['file.content'] = head(f.content, 300), (out['file.contentLength'] = f.content.length)
      if (typeof f.base64 === 'string') out['file.base64Length'] = f.base64.length
    } else out.resultJson = head(JSON.stringify(res), 2000)
  } else if (res !== undefined) out.result = head(JSON.stringify(res), 2000)
  return out
}

// A call's or a check's arguments as a link received them: the path and the reserved keys, nothing of a body.
function argsOf(e) {
  if (!e || typeof e !== 'object') return e
  const out = {}
  for (const k of Object.keys(e)) {
    const v = e[k]
    if (k === 'input' && v && typeof v === 'object') out.input = argsOf(v)
    else out[k] = typeof v === 'string' ? head(v, 600) : v
  }
  return out
}

const traceOf = (trace) =>
  (trace ?? []).map((t) => ({
    index: t.index,
    plugin: t.plugin,
    tier: t.tier,
    event: t.event,
    outcome: t.outcome,
    reason: t.reason,
    ms: t.ms,
    received: argsOf(t.received),
    returned: shapeOf(t.returned),
    returnedRaw: rawOf(t.returned),
  }))

let nonceRefused = false
// The answer whole where it is small (a refusal, a probe's small text), for the findings to compare byte for byte.
const rawOf = (r) => {
  try {
    return JSON.stringify(r).length <= 20000 ? r : undefined
  } catch {
    return undefined
  }
}

async function act($, a, where) {
  const input = { file_path: a.path }
  if (a.offset !== undefined) input.offset = a.offset
  if (a.limit !== undefined) input.limit = a.limit
  const out = { act: a.act, label: a.label, where, input }
  if (a.check && a.path !== undefined) {
    const t0 = Date.now()
    out.checkStartedAt = t0
    try {
      out.check = await $.tool.check({ tool: 'Read', input })
    } catch (error) {
      out.checkError = msg(error)
    }
    out.checkEndedAt = Date.now()
  }
  if (a.call && a.path !== undefined) {
    const args = { tool: 'Read', ...input }
    if (a.nonce && !nonceRefused) args.tool_use_id = a.nonce
    out.callArgs = argsOf(args)
    out.callStartedAt = Date.now()
    try {
      const r = await $.tool.call(args)
      out.call = shapeOf(r)
      out.callRaw = rawOf(r)
    } catch (error) {
      out.callError = msg(error)
      // A caller's own id refused: said once, and the act made again without it (correlated by its window instead).
      if (args.tool_use_id !== undefined) {
        nonceRefused = true
        out.nonceRefused = out.callError
        delete args.tool_use_id
        out.callArgs = argsOf(args)
        out.callStartedAt = Date.now()
        try {
          const r = await $.tool.call(args)
          out.call = shapeOf(r)
          out.callRaw = rawOf(r)
          delete out.callError
        } catch (error2) {
          out.callError = msg(error2)
        }
      }
    }
    out.callEndedAt = Date.now()
  }
  if (a.stat && a.path !== undefined) {
    try {
      out.statResolved = await $.fs.stat(a.path, { resolve: true })
    } catch (error) {
      out.statResolvedError = msg(error)
    }
    try {
      out.stat = await $.fs.stat(a.path)
    } catch (error) {
      out.statError = msg(error)
    }
  }
  if (a.dirs) out.dirs = await dirsOf($)
  await log($, 'act', out)
  return out
}

async function dirsOf($) {
  const out = {}
  for (const [k, f] of [
    ['cwd', () => $.session.cwd()],
    ['root', () => $.session.root()],
    ['version', () => $.session.version()],
  ]) {
    try {
      out[k] = await f()
    } catch (error) {
      out[k + 'Error'] = msg(error)
    }
  }
  try {
    const s = await $.settings.read()
    const p = s && typeof s === 'object' && s.permissions && typeof s.permissions === 'object' ? s.permissions : {}
    out.settingsPermissions = { additionalDirectories: p.additionalDirectories, allow: p.allow, deny: p.deny, defaultMode: p.defaultMode }
  } catch (error) {
    out.settingsError = msg(error)
  }
  return out
}

// A model's call names its act by number alone, so no path enters the conversation: the act's spec is a file.
async function doOp($, a, where) {
  if (a.op === 'act' && a.path === undefined && typeof a.act === 'number' && dir) {
    try {
      a = { ...JSON.parse(await $.fs.read(`${dir}/spec/${a.act}.json`)), ...a }
    } catch (error) {
      return { error: `no spec for act ${a.act}: ${msg(error)}` }
    }
  }
  switch (a.op) {
    case 'act':
      return act($, a, where)
    case 'dirs': {
      const out = { where, dirs: await dirsOf($) }
      await log($, 'dirs', out)
      return out
    }
    default:
      return { error: 'unknown op ' + a.op }
  }
}

// One registration, kept apart so an event a build does not know fails alone.
function hook(on, ...args) {
  try {
    on(...args)
  } catch (error) {
    pendingFailures.push(`${args[0]}: ${msg(error)}`)
  }
}
const pendingFailures = []

export const register = (on) => {
  hook(on, 'session.start', async ($, e, next) => {
    dir = await $.env.get('QC9_DIR')
    const result = await next(e)
    let version
    try {
      version = await $.session.version()
    } catch (error) {
      version = { error: msg(error) }
    }
    await log($, 'loaded', { plugin: 'qc9probe', e: { source: e.source, isInteractive: e.isInteractive, cwd: e.cwd }, version, registrationFailures: pendingFailures, dirs: await dirsOf($) })
    try {
      const r = await $.tool.register({
        name: 'ask',
        description: 'Probe tool: runs one probe act.',
        inputSchema: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'], additionalProperties: true },
      })
      await log($, 'registered', { r })
    } catch (error) {
      await log($, 'register-failed', { error: msg(error) })
    }
    if (dir) {
      $.clock.every(300, async () => {
        let entries = []
        try {
          entries = await $.fs.list(`${dir}/cmd`)
        } catch {
          return
        }
        for (const entry of entries) {
          if (!entry.name.endsWith('.json') || seen.has(entry.name)) continue
          seen.add(entry.name)
          let out
          try {
            out = await doOp($, JSON.parse(await $.fs.read(`${dir}/cmd/${entry.name}`)), 'timer ' + entry.name)
          } catch (error) {
            out = { error: msg(error) }
          }
          await $.fs.write(`${dir}/res/${entry.name}`, JSON.stringify(out, null, 1))
        }
      })
    }
    return result
  })

  // The module's own hook on every Read call it hears: what it was handed, who raised it, what settled beneath.
  hook(on, 'tool.call', { tool: 'Read' }, async ($, e, next) => {
    const rec = { tool_use_id: e.tool_use_id, agentId: e.agentId, received: argsOf(e), origin: next.origin, startedAt: Date.now() }
    let r
    let failed
    try {
      r = await next(e)
    } catch (error) {
      failed = error
      rec.rejected = msg(error)
    }
    rec.endedAt = Date.now()
    if (!failed) (rec.next = shapeOf(r)), (rec.nextRaw = rawOf(r))
    rec.trace = traceOf(next.trace)
    const engine = (next.trace ?? []).find((t) => t.plugin === 'engine')
    rec.engineReached = engine !== undefined
    if (engine) {
      rec.engineReceivedPath = engine.received?.file_path
      rec.engineReturnedHash = hashOf(engine.returned)
      rec.nextHash = failed ? null : hashOf(r)
      rec.engineReturnedIsNext = !failed && engine.returned === r
    }
    await log($, 'own-read-call', rec)
    if (failed) throw failed
    return r
  })

  hook(on, 'tool.check', { tool: 'Read' }, async ($, e, next) => {
    const rec = { tool_use_id: e.tool_use_id, agentId: e.agentId, received: argsOf(e), origin: next.origin, startedAt: Date.now() }
    const r = await next(e)
    rec.endedAt = Date.now()
    rec.next = r
    rec.trace = traceOf(next.trace)
    await log($, 'own-read-check', rec)
    return r
  })

  hook(on, 'tool.call', { tool: TOOL }, async ($, e, next) => {
    const a = Object.fromEntries(Object.entries(e).filter(([k]) => !['tool', 'tool_use_id', 'agentId', 'consent'].includes(k)))
    const out = await doOp($, a, `tool ${e.tool_use_id}`)
    // The model reads no path and nothing of the answer: the record is the log.
    return { result: `qc9 act ${a.act ?? a.op} done${out && out.error ? ': ' + out.error : ''}` }
  })

  hook(on, 'classic.DirectoryAdded', { hook_event_name: 'DirectoryAdded' }, async ($, e, next) => {
    await log($, 'directory-added', { e })
    return next(e)
  })
  hook(on, 'classic.CwdChanged', { hook_event_name: 'CwdChanged' }, async ($, e, next) => {
    await log($, 'cwd-changed', { e })
    return next(e)
  })
}
