// R2: the remote surface's wire answers and pushes as MAWS's shapes (shared/engine/surface.ts): the pane roster,
// camelCased with its defaults, and one render answer with what a replay's empty answer leaves out filled in (no tree
// is the engine's own drawing, not hooked). Pure; the normaliser and the X2 handlers share them.
import { ENGINE_NODE, type PaneRoster, type RenderAnswer, type TextRun } from '@shared/engine/surface';
import type { UiPanesResponse, UiPaneWire, UiRenderResponse, UiTextRunWire } from '@shared/wire/control';

const paneOf = (p: UiPaneWire) => ({
  id: p.id,
  title: p.title,
  plugin: p.plugin,
  closeOnEscape: p.close_on_escape === true,
  holdToasts: p.hold_toasts === true,
  rows: p.rows ?? null,
  columns: p.columns ?? null,
  ...(p.placement !== undefined && { placement: p.placement }),
  ...(p.background_color !== undefined && { backgroundColor: p.background_color }),
});

export function rosterOf(wire: UiPanesResponse): PaneRoster {
  return {
    panes: (wire.panes ?? []).map(paneOf),
    shownId: wire.shown_id ?? null,
    focusedId: wire.focused_id ?? null,
    focusRequestedId: wire.focus_requested_id ?? null,
  };
}

export function renderAnswerOf(wire: UiRenderResponse, asked: Record<string, unknown>): RenderAnswer {
  return {
    tree: wire.tree ?? ENGINE_NODE,
    props: wire.props ?? asked,
    rewritten: wire.rewritten ?? false,
    hooked: wire.hooked ?? false,
    ...(wire.drawn_by && { drawnBy: wire.drawn_by }),
    ...(wire.client_modules && { clientModules: wire.client_modules }),
  };
}

// The painted runs of a fill and of a live edit's answer, the fields a later engine adds left out.
export const textRunsOf = (wire: readonly UiTextRunWire[]): TextRun[] =>
  wire.map(({ start, end, color, backgroundColor, dimColor, bold, italic, underline, strikethrough }) => ({
    start, end, ...(color !== undefined && { color }), ...(backgroundColor !== undefined && { backgroundColor }), ...(dimColor !== undefined && { dimColor }),
    ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }), ...(underline !== undefined && { underline }), ...(strikethrough !== undefined && { strikethrough }),
  }));
