import type { Register } from 'claude-code'
const last = { plugin: 'g-text', key: 'last' } as const
async function log($: any, s: string) { await $.state.set(last, s) }
export const register: Register = on => {
  on('session.start', async ($, e, next) => { await $.command.register({ name: 'g-text', description: 'Text gallery pane' }); await $.command.register({ name: 'g-layout', description: 'Layout gallery pane' }); await $.command.register({ name: 'g-controls', description: 'Controls gallery pane' }); await $.command.register({ name: 'g-media', description: 'Media gallery pane' }); return next(e) })
  for (const c of ['g-text', 'g-layout', 'g-controls', 'g-media'] as const) on('command.run', { command: c }, async $ => { await $.ui.open({ id: c, title: c }); return { text: `${c} opened` } })
  on('ui.render', { component: 'Pane', requestId: 'g-text' }, ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const keys = ['text','inactive','subtle','suggestion','success','error','warning','claude','permission','planMode','autoAccept','promptBorder','diffAdded','diffRemoved']
    return <Box flexDirection="column" gap={1}>
      <Text weight="bold" size="title">size title</Text>
      <Text size="heading">size heading</Text><Text>size body</Text><Text size="footnote">size footnote</Text><Text size="caption">size caption</Text>
      <Box gap={2} flexWrap="wrap"><Text weight="regular">regular</Text><Text weight="medium">medium</Text><Text weight="semibold">semibold</Text><Text weight="bold">bold</Text><Text italic>italic</Text><Text underline>underline</Text><Text strikethrough>strike</Text><Text inverse>inverse</Text><Text dimColor>dim</Text></Box>
      <Text>mono: <Text mono>iiii|MMMM|0123</Text> plain: iiii|MMMM|0123</Text>
      <Box flexDirection="column"><Text tabular>tabular 1111111</Text><Text tabular>tabular 8888888</Text></Box>
      <Box gap={2} flexWrap="wrap">{keys.map(k => <Text color={k}>{k}</Text>)}</Box>
      <Box gap={2} flexWrap="wrap"><Text color="#d97757">hex</Text><Text color="rgb(0,160,90)">rgb</Text><Text color="magenta">magenta</Text><Text color="cyan">cyan</Text><Text backgroundColor="#ffe08a" color="#333333">hex bg</Text><Text backgroundColor="success" color="inverseText">theme bg</Text></Box>
      <Box width={30}><Text maxLines={2}>maxLines two: the quick brown fox jumps over the lazy dog and runs away again and again until nobody can see it any more at all</Text></Box>
      <Box width={30}><Text wrap="truncate-end">truncate-end: the quick brown fox jumps over the lazy dog</Text></Box>
      <Text dir="rtl">MAWS שלום עולם 123</Text>
    </Box>
  })
  on('ui.render', { component: 'Pane', requestId: 'g-layout' }, ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    return <Box flexDirection="column" gap={1}>
      <Text>step gaps (md) between chips:</Text>
      <Box gap="md">{['a','b','c'].map(x => <Box paddingX="sm" backgroundColor="promptBorder"><Text>{x}</Text></Box>)}</Box>
      <Text>percent bar, 60%:</Text>
      <Box width="100%" height={0.3} backgroundColor="promptBorder"><Box width="60%" height={0.3} backgroundColor="success" /></Box>
      <Box borderStyle="round" borderColor="#d97757" paddingX={1}><Text>round, hex border</Text></Box>
      <Box borderStyle="double" paddingX={1}><Text>double border</Text></Box>
      <Text>absolute card over the row:</Text>
      <Box height={3} backgroundColor="promptBorder"><Text>base row</Text><Box position="absolute" top={1} left={6} backgroundColor="#d97757" paddingX={1}><Text color="#ffffff">absolute at 6,1</Text></Box></Box>
      <Text>blurred glow under sharp text:</Text>
      <Box mono height={2}><Box position="absolute" blur={1.2} width={8} height={1} backgroundColor="#d97757" /><Box position="absolute"><Text>glowing</Text></Box></Box>
      <Text>mono art:</Text>
      <Box mono flexDirection="column"><Text>{'+----+----+'}</Text><Text>{'| ii | MM |'}</Text><Text>{'+----+----+'}</Text></Box>
      <Text>overflowX scroll table:</Text>
      <Box overflowX="scroll" flexDirection="column"><Text mono>{'name'.padEnd(20)}{'value'.padEnd(60)}end-of-row-1</Text><Text mono>{'longer name'.padEnd(20)}{'12345'.padEnd(60)}end-of-row-2</Text></Box>
      <Text>hover reveal (keyed row):</Text>
      <Box key="row1" gap={1} hover={{ backgroundColor: 'promptBorder' }}><Text>hover me</Text><Box display="none" hover={{ display: 'flex' }}><Text color="success">revealed</Text></Box></Box>
      <Box gap={1}><Text hover={{ scope: 'grp', color: 'error' }}>scope A</Text><Text hover={{ scope: 'grp', color: 'error' }}>scope B lights with A</Text></Box>
      <Box><Button key="b1" onPress={() => log($, "one")}>One</Button><Button key="b2" onPress={() => log($, "two")}>Two</Button></Box>
      {Array.from({ length: 40 }, (_, i) => <Text dimColor>filler row {i + 1}</Text>)}
      <Box overflowY="scroll" flexDirection="column"><Text>scroll region</Text></Box>
    </Box>
  })
  on('ui.render', { component: 'Pane', requestId: 'g-controls' }, async ($, e) => {
    const { Box, Text, Button, Input, Select, Link, Progress } = $.ui.resolve(e)
    const { value = 'nothing yet' } = await $.state.get(last) as any
    return <Box flexDirection="column" gap={1}>
      <Text>last act: {value}</Text>
      <Box gap={1} flexWrap="wrap"><Button key="def" autoFocus onPress={() => log($, 'def')}>Default</Button><Button key="pri" variant="primary" onPress={() => log($, 'primary')}>Primary</Button><Button key="sec" variant="secondary" onPress={() => log($, 'secondary')}>Secondary</Button><Button key="plain" plain onPress={() => log($, 'plain')}>Plain</Button><Button key="hk" hotkey="1" plain onPress={() => log($, 'hotkey 1')}>Yes</Button><Button key="hk2" hotkey="/" onPress={() => log($, 'hotkey /')}>Slash</Button><Button key="dim" dimColor onPress={() => log($, 'dim')}>Dim</Button><Button key="x" role="dismiss" onPress={() => log($, 'dismiss')}>Dismiss</Button></Box>
      <Button key="card" onPress={() => log($, 'card')}><Box flexDirection="column" padding={1} borderStyle="round"><Text weight="semibold">Card button</Text><Text dimColor>second line in a Box</Text></Box></Button>
      <Input key="one" label="Name" placeholder="one line" submitLabel="save" onInput={(v: any) => log($, 'typing ' + JSON.stringify(v))} onSubmit={(v: any) => log($, 'submit ' + JSON.stringify(v))} />
      <Input key="multi" label="Notes" rows={4} placeholder="four lines, Shift+Enter for a new line" onSubmit={(v: any) => log($, 'multi ' + JSON.stringify(v))} />
      <Select key="sel" label="Pick" options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} value="b" onSelect={(v: any) => log($, 'select ' + JSON.stringify(v))} />
      <Link href="https://example.com/">A link</Link>
      <Progress label="Indexing" value={0.42} />
      <Progress label="Uploading" value={412} max={900} valueText="412 of 900" color="success" />
      <Progress label="Waiting" />
    </Box>
  })
  on('ui.render', { component: 'Pane', requestId: 'g-media' }, ($, e) => {
    const t = $.ui.resolve(e) as any; const { Box, Text, Code, Markdown, Svg, Image, Client } = t
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGM4UxHz//9/BiAGsgBBhAk7NgO7ZQAAAABJRU5ErkJggg=='
    return <Box flexDirection="column" gap={1}>
      <Text>Client:</Text>
      <Client key="counter" module="./counter.tsx" props={{ start: 3 }} width={40} height={4} />
      <Text>Code with startLine 40:</Text>
      <Code language="ts" startLine={40} source={'const a: number = 1\nexport function f() { return a }'} />
      <Text>Code diff:</Text>
      <Code format="diff" path="a.ts" source={'@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2\n const b = 3'} />
      <Markdown key="md" onLinkPress={() => log($, 'link')} text={'**Markdown** with [a link](https://example.com/x) and a table\n\n| a | b |\n|---|---|\n| 1 | 2 |'} />
      <Text>Svg still and interactive:</Text>
      <Box gap={2}><Svg alt="circle" width={60} height={60} source={'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><circle cx="30" cy="30" r="25" fill="#d97757"/></svg>'} /><Svg isInteractive alt="hover square" width={60} height={60} source={'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><style>rect:hover{fill:green}</style><rect width="50" height="50" fill="steelblue"/></svg>'} /></Box>
      <Text>Image 8x4 cells:</Text>
      <Image source={{ png }} columns={8} rows={4} alt="checker" />
      <Text>end of media</Text>
    </Box>
  })
}
