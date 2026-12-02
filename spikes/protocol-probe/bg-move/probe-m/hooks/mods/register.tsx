import type { On, EngineInterface } from 'claude-code'

// The rig copies this plugin into the run's directory (bgmove.py `stage`): run/ and cmdpipe.py are beside the copy.
const runDir = ($: EngineInterface) => `${$.plugin.root}/../run`
let inst = ''

async function log($: EngineInterface, what: Record<string, unknown>) {
  const at = await $.clock.now()
  let sid: unknown
  try {
    sid = await $.session.id()
  } catch (error) {
    sid = 'ERR ' + String(error).slice(0, 120)
  }
  const line = JSON.stringify({ at, inst, sid, ...what })
  await $.process.run(['/bin/sh', '-c', 'printf "%s\\n" "$1" >> "$2"; echo $PPID', 'sh', line, runDir($) + '/events.jsonl'])
}

async function run($: EngineInterface, line: string) {
  const [verb, tag, ...rest] = line.split(' ')
  const text = rest.join(' ')
  try {
    if (verb === 'submit') {
      const r = await $.prompt.submit({ text, asUser: true })
      await log($, { ev: 'submit-resolved', tag, r })
    } else if (verb === 'info') {
      const info = await $.session.info()
      const surfaces = await $.session.surfaces().catch((e: unknown) => 'ERR ' + String(e))
      await log($, { ev: 'info', tag, info: { state: (info as { state?: unknown }).state, isWorkspaceRemote: (info as { isWorkspaceRemote?: unknown }).isWorkspaceRemote, transcriptPath: (info as { transcriptPath?: unknown }).transcriptPath }, surfaces })
    } else if (verb === 'send') {
      const [to, ...words] = rest
      const r = await $.session.send({ to: { sessionId: to }, text: words.join(' ') } as never)
      await log($, { ev: 'send-resolved', tag, to, r })
    } else if (verb === 'append') {
      const r = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } } as never)
      await log($, { ev: 'append-resolved', tag, r })
    }
  } catch (error) {
    await log($, { ev: 'error', verb, tag, error: String(error).slice(0, 300) })
  }
}

export function register(on: On) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    inst = String(await $.clock.now()) + '-' + String(Math.floor(Math.random() * 1e6))
    void (async () => {
      const child = $.process.spawn({ argv: ['/usr/bin/python3', '-u', `${$.plugin.root}/../cmdpipe.py`, runDir($) + '/cmd'] })
      let pending = ''
      for await (const piece of child) {
        if (piece.stream !== 'stdout') continue
        pending += piece.text
        let i
        while ((i = pending.indexOf('\n')) >= 0) {
          const l = pending.slice(0, i)
          pending = pending.slice(i + 1)
          void run($, l)
        }
      }
    })()
    const pid = await $.process.run(['/bin/sh', '-c', 'echo $PPID'])
    await log($, { ev: 'session.start', source: (e as { source?: unknown }).source, pid: (pid as { stdout?: string }).stdout?.trim() })
    return started
  })
  on('session.end', async ($, e, next) => {
    await log($, { ev: 'session.end', reason: (e as { reason?: unknown }).reason })
    return next(e)
  })
  on('session.attach', async ($, e, next) => {
    await log($, { ev: 'session.attach', e })
    return next(e)
  })
  on('session.detach', async ($, e, next) => {
    await log($, { ev: 'session.detach', e })
    return next(e)
  })
  on('session.state', async ($, e, next) => {
    await log($, { ev: 'session.state', e })
    return next(e)
  })
  on('turn.start', async ($, e, next) => {
    await log($, { ev: 'turn.start', agentId: e.agentId, text: e.text.slice(0, 60) })
    return next(e)
  })
  on('prompt.submit', async ($, e, next) => {
    await log($, { ev: 'prompt.submit', origin: e.origin, text: e.text.slice(0, 60) })
    return next(e)
  })
}
