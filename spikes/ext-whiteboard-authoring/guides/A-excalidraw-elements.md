# Whiteboard: writing a board (format A, Excalidraw elements)

A Whiteboard board is a document made of files. Each file is one element of an Excalidraw (0.18) scene, as a JSON
object, at `elements/<id>.json`. You draw by writing these files; the person opens the board in MAWS, whose page
loads every file into Excalidraw. The page does not change your files. When it loads them it only re-measures text
(so a label's width and height need not be exact) and re-centres a container's label in it, growing the container if
the text does not fit; everything else is drawn exactly as you wrote it, so the geometry, the bindings and the order
are yours to get right.

## Files

- One element per file, `elements/<id>.json`. `<id>` is the element's `id` field, letters, digits, `-` and `_`
  only, unique in the board. Choose readable ids (`api-gateway`, `api-gateway-label`, `gw-to-auth`).
- Every field listed below is required in every element; write them all, with the values shown unless you mean
  otherwise.

## Fields of every element

```json
{
  "id": "auth", "type": "rectangle",
  "x": 100, "y": 80, "width": 180, "height": 70, "angle": 0,
  "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid",
  "strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100,
  "roundness": { "type": 3 },
  "groupIds": [], "frameId": null, "boundElements": [],
  "index": "a0", "seed": 1001, "version": 1, "versionNonce": 0, "isDeleted": false,
  "updated": 1, "link": null, "locked": false
}
```

- `type`: `rectangle`, `ellipse`, `diamond`, `text`, `arrow`, `line` or `frame`.
- `strokeStyle`: `solid`, `dashed` or `dotted`. `fillStyle`: `solid` (flat), `hachure` or `cross-hatch`.
  `backgroundColor`: a colour or `transparent`.
- `roundness`: `{ "type": 3 }` for a rounded rectangle, `{ "type": 2 }` for a rounded diamond, line or arrow, `null`
  for sharp corners and for ellipses, text and frames.
- `seed`: any positive integer, different per element (it fixes the hand-drawn wobble).
- `index`: the drawing order. Elements are drawn in byte order of `index` (digits sort before capitals, capitals
  before lower case), later ones on top. Use `a` followed by one character, in order `a0`…`a9`, `aA`…`aZ`,
  `aa`…`az` (62 keys), then `b` followed by two characters, `b00`, `b01`, …, `b0z`, `b10`, … Every element needs a
  distinct key.
- `groupIds`: the groups the element belongs to, innermost first. Elements sharing a string are selected and moved
  together. A label shares its container's groups.
- `frameId`: the `id` of the frame the element sits in, or `null`.
- `boundElements`: the labels and arrows attached to this element (see below), or `[]`.

## Text

```json
{ "type": "text", "x": 120, "y": 40, "width": 132, "height": 25,
  "text": "Payments tier", "originalText": "Payments tier",
  "fontSize": 20, "fontFamily": 5, "lineHeight": 1.25,
  "textAlign": "left", "verticalAlign": "top", "containerId": null, "autoResize": true,
  "roundness": null, "...": "every field of every element" }
```

- `text` and `originalText` hold the same string; put `\n` where a line should break.
- `width` ≈ `0.6 × fontSize × characters` of the longest line; `height` = `lines × 1.25 × fontSize`.
- `fontFamily`: `5` hand-drawn (default), `6` plain sans, `8` monospace. `fontSize`: 16 small, 20 normal, 28 large,
  36 title.
- `textAlign`: `left`, `center` or `right`, and `x` is the left edge of the text box.

## A label inside a shape

A label is a separate text element bound to its container, both ways:

- The text has `"containerId": "<container id>"`, `"textAlign": "center"`, `"verticalAlign": "middle"`, and is
  centred in the container: `x = container.x + (container.width - width) / 2`,
  `y = container.y + (container.height - height) / 2`.
- The container lists it: `"boundElements": [{ "type": "text", "id": "<text id>" }]` (with its arrows after it).
- Its `strokeColor` is the text colour; its `index` comes after its container's.

## Arrows

```json
{ "id": "gw-to-auth", "type": "arrow",
  "x": 285, "y": 115, "width": 110, "height": 0,
  "points": [[0, 0], [110, 0]],
  "startBinding": { "elementId": "gateway", "focus": 0, "gap": 5 },
  "endBinding": { "elementId": "auth", "focus": 0, "gap": 5 },
  "startArrowhead": null, "endArrowhead": "arrow", "elbowed": false, "lastCommittedPoint": null,
  "roundness": { "type": 2 }, "boundElements": [], "...": "every field of every element" }
```

- `points` are relative to `x`, `y`, and the first point is `[0, 0]`. `width` and `height` are the extent of the
  points (largest minus smallest x, and y). Two points make a straight arrow; add points between them for a bend.
- **Binding.** An arrow attached to a shape has `startBinding` / `endBinding`
  `{ "elementId": "<shape id>", "focus": 0, "gap": 5 }`, and the shape lists the arrow in its `boundElements` as
  `{ "type": "arrow", "id": "<arrow id>" }`. Both sides are required: a binding the shape does not list does not
  follow the shape when the person moves it.
- **Where the ends go.** Each bound end must sit on its shape's outline, 5px outside it, on the line from the next
  point of the arrow toward the shape's centre. For a straight arrow between two shapes side by side
  (`a` left of `b`, centres at the same height `cy`): start at `(a.x + a.width + 5, cy)`, end at `(b.x - 5, cy)`.
  For shapes above each other use the bottom and top edges. For a slanted arrow between rectangles, intersect the
  line between the two centres with each rectangle grown by 5px.
- `startArrowhead` / `endArrowhead`: `null`, `arrow`, `triangle`, `dot`, `bar`. A dashed arrow has
  `"strokeStyle": "dashed"`.
- **A label on an arrow** is a text element with `"containerId": "<arrow id>"`, `textAlign` `center`,
  `verticalAlign` `middle`, centred on the middle of the arrow, and the arrow lists it in `boundElements` as
  `{ "type": "text", "id": "<text id>" }`.

## Lines

A `line` is an arrow without bindings or heads: `points`, `width`, `height` as for arrows, `"startBinding": null`,
`"endBinding": null`, `"startArrowhead": null`, `"endArrowhead": null`, `"lastCommittedPoint": null`.

## Frames

A frame is a titled region: `{ "type": "frame", "name": "Login sequence", "x", "y", "width", "height",
"roundness": null, ... }`. Its title is drawn above its top-left corner. Elements inside it carry
`"frameId": "<frame id>"` and must lie wholly inside its box: what sticks out is cut off. Give the frame the lowest
`index`.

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

Check every file: valid JSON, all fields present, ids unique and equal to the file names, every `containerId`,
`elementId` and `frameId` naming an element that exists, every binding listed on both sides, every `index`
distinct, and every bound arrow end 5px outside its shape.
