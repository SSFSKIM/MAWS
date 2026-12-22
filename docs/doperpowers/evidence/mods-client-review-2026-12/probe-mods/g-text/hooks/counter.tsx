export default function Counter(props: any, surface: any) {
  const { Box, Text, Button } = surface.elements
  const n = surface.state ?? props.start
  return <Box flexDirection="column"><Text>Client counter {n}, {surface.columns}x{surface.rows}</Text><Button key="inc" onPress={() => surface.setState(n + 1)}>Add one</Button></Box>
}
