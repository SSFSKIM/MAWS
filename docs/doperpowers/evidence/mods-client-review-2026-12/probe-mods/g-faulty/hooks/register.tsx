import type { Register } from 'claude-code'
export const register: Register = on => {
  on('session.start', async ($, e, next) => { for (const n of ['throw', 'hang', 'bad', 'big']) await $.command.register({ name: `f-${n}`, description: `faulty ${n}` }); return next(e) })
  for (const n of ['throw', 'hang', 'bad', 'big'] as const) on('command.run', { command: `f-${n}` }, async $ => { await $.ui.open({ id: `f-${n}`, title: `f-${n}` }); return { text: `f-${n} opened` } })
  on('ui.render', { component: 'Pane', requestId: 'f-throw' }, () => { throw new Error('deliberate') })
  on('ui.render', { component: 'Pane', requestId: 'f-hang' }, () => new Promise(() => {}))
  on('ui.render', { component: 'Pane', requestId: 'f-bad' }, () => ({ type: 'Nope', props: { x: 1 } }) as any)
  on('ui.render', { component: 'Pane', requestId: 'f-big' }, ($, e) => { const { Box, Text } = $.ui.resolve(e); return <Box flexDirection="column">{Array.from({ length: 3000 }, (_, i) => <Text>row {i}</Text>)}</Box> })
}
