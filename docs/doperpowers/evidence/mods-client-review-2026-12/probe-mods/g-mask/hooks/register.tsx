import type { Register } from 'claude-code'
// A field that redraws itself as dots after each letter, as a secret field does; it shows what it ended up holding.
const real = { plugin: 'g-mask', key: 'real' } as const
const stored = { plugin: 'g-mask', key: 'stored' } as const
export const register: Register = on => {
  on('session.start', async ($, e, next) => { await $.command.register({ name: 'g-mask', description: 'Masked field pane' }); return next(e) })
  on('command.run', { command: 'g-mask' }, async $ => { await $.state.set(real, ''); await $.ui.open({ id: 'mask', title: 'Masked field' }); return { text: 'mask opened' } })
  on('ui.render', { component: 'Pane', requestId: 'mask' }, async ($, e) => {
    const { Box, Text, Input } = $.ui.resolve(e)
    const { value = '' } = await $.state.get(real); const { value: kept = '(none)' } = await $.state.get(stored)
    const take = async (typed: string) => { const { value: had = '' } = await $.state.get(real); const dots = (/^•*/.exec(typed) ?? [''])[0].length; const now = had.slice(0, dots) + typed.slice(dots).replace(/•/g, ''); await $.state.set(real, now); return now }
    return <Box flexDirection="column" gap={1}><Text>held: {kept}</Text><Input key="f" autoFocus label="Value" value={'•'.repeat(value.length)} onInput={async (v: any) => { await take(typeof v === 'string' ? v : v.value) }} onSubmit={async (v: any) => { const now = await take(typeof v === 'string' ? v : v.value); await $.state.set(stored, now) }} /></Box>
  })
}
