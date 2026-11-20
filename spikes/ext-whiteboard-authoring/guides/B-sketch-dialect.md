# Whiteboard: writing a board (format B, sketch files)

A Whiteboard board is a document made of files. Each file is one element, as a short JSON object, at
`elements/<id>.json`. You draw by writing these files; the person opens the board in MAWS, whose page expands them
into a full Excalidraw scene when it loads: it measures text, wraps and centres each label inside its shape (making
the shape taller if the label does not fit), and draws every attached arrow from shape to shape. It never writes what
it worked out back into your files. Write only what you mean; leave out anything the page works out.

## Files

- One element per file, `elements/<id>.json`. The file name is the element's id: letters, digits, `-` and `_` only,
  unique in the board. Choose readable ids (`api-gateway`, `gw-to-auth`). Do not write an `id` field.
- Other elements refer to an element by this id.

## Shapes

```json
{ "type": "rectangle", "x": 100, "y": 80, "width": 180, "height": 70,
  "label": { "text": "Auth service" }, "backgroundColor": "#a5d8ff" }
```

- `type`: `rectangle`, `ellipse` or `diamond`. `x`, `y` is the top-left corner.
- `label` (optional): `{ "text": "...", "fontSize": 20, "textAlign": "center", "verticalAlign": "middle" }`; only
  `text` is required. The page wraps it to the shape's width and centres it. Put `\n` in the text to force a break.

## Text

```json
{ "type": "text", "x": 120, "y": 40, "text": "Payments tier", "fontSize": 28 }
```

- Free text, not attached to anything. `x`, `y` is the top-left corner of the text; the page measures its size.
- `fontSize`: 16 small, 20 normal (default), 28 large, 36 title. `fontFamily`: `5` hand-drawn (default), `6` plain
  sans, `8` monospace. `textAlign`: `left` (default), `center`, `right`.

## Arrows

```json
{ "type": "arrow", "start": { "id": "api-gateway" }, "end": { "id": "auth" }, "label": { "text": "verify token" } }
```

- **Attached arrows.** With `start` and `end` naming shapes, write no coordinates: the page draws the arrow straight
  between the two shapes, each end on its shape's outline, and keeps it attached when a person moves a shape. To
  bend it, add `"via": [[x, y], ...]`, the absolute points it passes through in order.
- **Free arrows.** Without `start` and `end`, give `"x"`, `"y"` and `"points"`: the points relative to `x`, `y`,
  the first `[0, 0]`. For example `"x": 100, "y": 300, "points": [[0, 0], [240, 0]]` runs 240px right from
  (100, 300). An arrow can have one end attached (`start` or `end`) and the other free; then give `x`, `y` and
  `points` too, and the attached end is moved onto its shape.
- `label` (optional): text drawn on the middle of the arrow, as for shapes.
- `startArrowhead` (default `null`) and `endArrowhead` (default `"arrow"`): `null`, `arrow`, `triangle`, `dot`,
  `bar`.

## Lines

```json
{ "type": "line", "x": 200, "y": 150, "points": [[0, 0], [0, 400]], "strokeStyle": "dashed" }
```

A line is drawn through its points (relative to `x`, `y`, the first `[0, 0]`). Arrows cannot attach to lines.

## Frames

```json
{ "type": "frame", "name": "Login sequence", "x": 0, "y": 0, "width": 1200, "height": 800 }
```

A frame is a titled region; its name is drawn above its top-left corner. An element inside it says so with
`"frameId": "<frame id>"`, and must lie wholly inside the frame's box: what sticks out is cut off. Leave out the
frame's `x`, `y`, `width` and `height` to have it fit around its members with a 20px margin.

## Style, groups and order (all optional, on any element)

- `strokeColor` (default `#1e1e1e`), `backgroundColor` (default `transparent`), `fillStyle` (`solid` default,
  `hachure`, `cross-hatch`), `strokeWidth` (`1`, `2` default, `4`), `strokeStyle` (`solid` default, `dashed`,
  `dotted`), `roughness` (`0` neat, `1` default hand-drawn, `2` sketchy), `opacity` (0 to 100), `roundness`
  (`null` for sharp corners; shapes and arrows are rounded by default).
- `groupIds`: `["tier-services"]`. Elements sharing a string are selected and moved together.
- `z`: the drawing order, a number (default `0`); lower is drawn first, under the rest; equal values are drawn in
  order of file name. Give a group's background box `"z": -1` so it is drawn under its members.

## Laying out a board

Coordinates are pixels at zoom 100%; x grows right, y grows down. Nobody renders your board before the person opens
it, so plan the geometry on paper first (or in a short script) and keep it simple:

- **Size a box from its text.** The default font (Excalifont, 20px) is about 0.6 × the font size wide per character
  and 1.25 × the font size tall per line. A box for a one-line label needs a width of at least
  `0.6 × 20 × characters + 30` and a height of at least 60; for a longer label, break it into two lines and make the
  box taller. Ellipses and diamonds hold much less text than their size suggests (the text area of an ellipse is
  about 70% of its width, of a diamond about half); prefer rectangles for long labels.
- **Use a grid.** Put nodes on rows and columns with at least 80px between boxes where an arrow with a label runs
  between them, and 50px otherwise. Align centres, so arrows are straight.
- **Arrows should not cross boxes.** Lay nodes out so that each arrow runs between neighbours; if one must go around,
  give it a bend (see the arrow format).
- **Titles and group backgrounds.** A titled background box for a group is a large rectangle with a light fill drawn
  *below* its members (earlier in drawing order), with the title as free text near its top-left corner, inside it,
  and the members placed below the title.
- **Colours.** Strokes `#1e1e1e`; light fills for backgrounds and groups, for example `#a5d8ff` (blue), `#b2f2bb`
  (green), `#ffec99` (yellow), `#ffc9c9` (red), `#d0bfff` (violet), `#e9ecef` (grey). Keep text dark.

## Before you finish

Check every file: valid JSON, every `start`, `end` and `frameId` naming an element's file that exists, every label
short enough for its shape, and every element of a frame inside it.
