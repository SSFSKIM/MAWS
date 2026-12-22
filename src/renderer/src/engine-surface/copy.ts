// The plugin pane tool's words (R2; PaneTool.tsx): its title, the panel "+" group of open panes, the placeholder until
// the plugin draws (one line since the word cut, P511) and a pane whose session is at rest.
export const PANE_COPY = {
  title: 'Plugin pane',
  menu: 'Plugin panes',
  notDrawn: (plugin: string) => `${plugin} has not drawn here yet`,
  resting: 'Shows again when the session runs',
} as const;
