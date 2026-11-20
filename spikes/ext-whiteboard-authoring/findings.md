# Spike: can an agent author Whiteboard boards from a guide alone?

2026-11-20 · branch `spike/ext-whiteboard-authoring` · for the apps design
(`docs/doperpowers/specs/2026-11-20-apps-design.md` §6 (a), §7 `store`, §13 Whiteboard) · findings only, no product code.

Setup: Excalidraw **0.18.1** (npm `latest`), React 19.2, Chromium headless shell (Playwright cache, rev 1255),
everything served from localhost with every other request aborted (none was attempted). The 1-minute load average
was **9.72 on 10 cores** at the start and 6.16 at the end; nothing here is a timing claim (a board loads and
settles in about 1 s either way).

## Verdict

**Yes: an agent can draw boards that open looking right from a written guide, with no page code on the machine.**
All 12 authored boards (3 boards × 2 formats × Opus and Sonnet) opened at the first attempt with nothing dropped,
no detached or one-sided binding, no text spilling out of its shape, no text on text and no clipped frame member.
Nine of the 12 had no flaw a person would fix. Three, all of them the 20-node diagram, had layout flaws only: arrows
crossing each other, labels on group borders, labels crowding short arrows. Both formats worked. The fresh agents saw only the guide and the brief,
and none could render its board.

**Take format B, the sketch dialect.** Both formats draw equally well, so the choice rests on what happens after
the first draw:

- **Attribution.** A person dragging a box with a label and two attached arrows changes **1 file in B, 4 in A**.
  Dragging a node in a group changes **5 files in B, 18 in A**. The file is the unit of attribution and of conflict
  with a concurrent agent write, so in A a person's drag takes the author's name off every arrow and label it
  touches.
- **Size and revision.** A B board is about 8× smaller (the 20-node diagram is 7.9 KB against 64 KB). It is cheap
  to read and revise from a listing. Revising the same request took 13k net tokens and 10 files in B, against 25k
  and 21 files in A. A's agent had to read every file to keep the fractional `index` order keys valid.
- **Invariants by construction.** Reciprocal bindings, label containment and arrow endpoints cannot be wrong in B,
  because the agent never writes them. A agents got them right too, but only by carrying a guide that is a third
  longer and writing 5 to 8 times the bytes.

The floor of §6 (a) holds, with one rule the page must keep (§3): **write only fields a person changed since load,
patched onto the file's own text.** Repairs then stay in memory, and nothing persists them.

## The harness

| piece | what it does |
|---|---|
| [page/main.jsx](page/main.jsx) | The loader page: fetch the board's file map, wait for Excalidraw's fonts, expand (B) or load and repair (A), `updateScene`, expose checks, serialisation, write rule |
| [page/dialect.js](page/dialect.js) | B: `expandB` (deterministic expansion) and `compactB` (an element's dialect form) |
| [page/rawA.js](page/rawA.js) | A: `A-raw` (Excalidraw's own `initialData` restore, nothing more) and `A-repair` (plus in-memory repair: re-measure and re-centre labels, grow a container, reciprocal bindings, re-route a detached bound end) |
| [page/geometry.js](page/geometry.js) | Arrow routing shared by both: a bound end sits 5px outside the target's outline on the line toward its centre (Excalidraw's own focus-0 geometry) |
| [page/checks.js](page/checks.js) | Structural checks on the elements Excalidraw holds after load, measuring **drawn** text with the loaded font, not the stored width |
| [judge.mjs](judge.mjs), [stability.mjs](stability.mjs), [edit.mjs](edit.mjs), [listing.mjs](listing.mjs) | Questions 2, 3, 4 and 5 |

Run with `pnpm install && node build.mjs`, then `node judge.mjs boards/B-2-opus`, and so on. Screenshots are the
Excalidraw view fitted to the content, as a person would see it. `exportToCanvas` at scale 2 misplaces the mask
under arrow labels in 0.18.1, so it was not used.

## 1. Authoring

**Guides.** [A: Excalidraw elements](guides/A-excalidraw-elements.md) (138 lines) and
[B: sketch dialect](guides/B-sketch-dialect.md) (104 lines) share one section on laying out a board. Both are copied
in full in the appendix. The briefs are in [briefs/](briefs/) and the author prompt in
[briefs/author-prompt.md](briefs/author-prompt.md). Each author was a fresh agent told to read only its guide, to
write files only into its board directory, and that it could use scripts but could not render. Opus is the class a
MAWS session runs; Sonnet is the cheaper comparison. One author ran per cell; there were no retries.

**Tokens** are the agent's context at hand-back less the 21.7k fixed preamble of any fresh agent (an agent told to
reply "ok" measured 21,720). They are net authoring cost, rounded.

| board | fmt | model | files | bytes | net tokens | time | first attempt | what was wrong | view |
|---|---|---|---|---|---|---|---|---|---|
| 1 pipeline | A | opus | 16 | 12.6K | 11.0k | 42 s | correct | nothing | [png](shots/A-1-opus.A-raw.png) |
| 1 pipeline | A | sonnet | 16 | 12.6K | 11.3k | 28 s | correct | nothing | [png](shots/A-1-sonnet.A-raw.png) |
| 1 pipeline | B | opus | 11 | 1.5K | 8.0k | 27 s | correct | nothing | [png](shots/B-1-opus.B.png) |
| 1 pipeline | B | sonnet | 10 | 1.3K | 7.8k | 15 s | correct | nothing | [png](shots/B-1-sonnet.B.png) |
| 2 architecture | A | opus | 83 | 64.5K | 39.9k | 300 s | acceptable | four long diagonal Services→Data arrows cross one another | [png](shots/A-2-opus.A-raw.png) |
| 2 architecture | A | sonnet | 84 | 65.1K | 39.7k | 243 s | acceptable | Payment→Stripe runs across the Data group and through "order.created"; "charge" crowds a short arrow | [png](shots/A-2-sonnet.A-raw.png) |
| 2 architecture | B | opus | 50 | 7.9K | 58.4k | 509 s | correct | nothing (it spent its extra tokens on a crossing-check script) | [png](shots/B-2-opus.B.png) |
| 2 architecture | B | sonnet | 50 | 8.5K | 32.3k | 201 s | acceptable | six arrow labels sit on group borders; "charge", "send" and "stream" cover most of 60px arrows; the "API" bend loops | [png](shots/B-2-sonnet.B.png) |
| 3 sequence | A | opus | 33 | 23.6K | 14.7k | 70 s | correct | nothing | [png](shots/A-3-opus.A-raw.png) |
| 3 sequence | A | sonnet | 33 | 23.6K | 12.4k | 41 s | correct | nothing | [png](shots/A-3-sonnet.A-raw.png) |
| 3 sequence | B | opus | 28 | 4.7K | 10.6k | 48 s | correct | nothing | [png](shots/B-3-opus.B.png) |
| 3 sequence | B | sonnet | 28 | 4.3K | 9.5k | 27 s | correct | nothing | [png](shots/B-3-sonnet.B.png) |

"correct" means nothing a person would fix. "acceptable" means structurally right, with layout a person might
nudge. No board was broken. Token cost follows layout effort, not the format: on board 2, Sonnet spent 40k on A and
32k on B, and Opus spent more on B only because it checked its own crossings. What the format changes is the
bytes an agent must emit and later read.

What the authors said the guides lacked, all of it answerable in a sentence:
- where a label sits on a bent arrow (asked by almost every author);
- which way a bound end leaves a shape when the arrow has `via` points;
- the text colour of an arrow's label (it follows the arrow's `strokeColor`);
- whether a board needs any file besides `elements/`;
- (B) that `textAlign: "center"` makes `x` the centre of a free text, which is what Excalidraw's converter does; the
  guide said top-left;
- (A) how `index` keys behave;
- revising: whether to reuse or rename ids, and how to find a group's members.

## 2. Judging after load

Checks per board ([results/](results/) holds every finding): text inside its container (measured as drawn); text on
text; free text across a shape's edge; partly overlapping shapes; arrows bound at both ends, reciprocal, and each
bound end within 14px of its target's outline; arrows crossing a shape that is not an endpoint or a group background
around one; arrow labels on their arrow and off shapes; frame members inside the frame (else clipped); a filled shape
drawn over something it contains; valid increasing `index`; elements dropped by the loader.

| board | A-raw (Excalidraw alone) | A-repair (the A page) | B |
|---|---|---|---|
| 1 opus / sonnet | clean / clean | clean, 0 repairs / clean, 0 repairs | clean / clean |
| 2 opus / sonnet | clean / 1 arrow crosses a group | same, 0 repairs | clean / 6 labels on group borders |
| 3 opus / sonnet | 8 free arrows (by design) | same, 0 repairs | 8 free arrows (by design) |

- Nothing was dropped and no `index` had to be rewritten: the A authors' fractional keys were all valid. No console
  error appeared beyond Chromium's `unload` policy notice.
- **A's in-memory repair was never needed.** The authors' text estimates (0.6 × size per character) fitted every
  label, and every binding was written on both sides. On load Excalidraw does not re-measure text, grow containers
  or fix one-sided bindings (`restore` with `repairBindings` repairs only text-container links), and the smoke board
  shows what that looks like when an author gets it wrong. So the A floor relies on the agent being careful; B does
  not.
- The B loader had three defects, found by these boards and fixed before the final run (every board above was
  re-judged on the final build). It fitted a frame around its shapes only, leaving lines out, so five lifelines were
  clipped. It lost a frame's explicit `x: 0`, because `convertToExcalidrawElements` reads frame geometry with `||`.
  And the check measured rectangle distance along a ray instead of as true distance. None of these was an authoring
  error.

## 3. Stability of in-memory repair

[stability.mjs](stability.mjs) loads each board twice with no edit. It compares the full serialisation (A: every
element as Excalidraw holds it; B: every element's dialect form) across the two loads and against the files on disk.

| board | load 1 vs load 2 | naive serialisation ≠ disk | fields | page's write after no edit |
|---|---|---|---|---|
| A-1 opus / sonnet | identical | 6/16, 6/16 | label `x`, `width` | none |
| A-2 opus / sonnet | identical | 38/83, 39/84 | label `x`, `width` (+3 `y`) | none |
| A-3 opus / sonnet | identical | 14/33, 14/33 | label `x`, `width` | none |
| B-1 opus / sonnet | identical | 0/11, 0/10 | none | none |
| B-2 opus / sonnet | identical | 5/50, 25/50 | `z` only | none |
| B-3 opus / sonnet | identical | 14/28, 21/28 | `z`, fitted frame geometry, explicit defaults, free arrows ±0.5px | none |

- **Deterministic: yes, in both formats.** Ids, geometry and order are identical across loads. In B this holds
  because ids come from file names, seeds and nonces from a hash of the id, `updated` is constant, order is (`z`,
  path), and the page waits for Excalidraw's font faces (`document.fonts.load` with the board's characters) before
  measuring. Measuring before the faces load uses the fallback font's metrics.
- **A naive writer would persist repairs.** In A, Excalidraw's re-measurement of labels (`refreshDimensions`) moves
  a third to a half of all label files. A page that wrote whole elements would rewrite them under the person's name
  at the first save. In B the dialect form equals the file except for what the dialect leaves implicit: `z`, which
  the page never changes; a frame's fitted geometry; explicit defaults; and a 0.5px nudge that
  `convertToExcalidrawElements` gives every arrow.
- **So "repairs stay in memory" is workable, given the write rule.** A file is written only when its element's form
  differs from the form it had at load, and the write patches only the differing fields onto the file's own JSON.
  After a no-edit load that rule wrote nothing on all 24 loads, in both formats, so the page is never tempted to
  persist. The rule needs the load baseline kept in memory; Excalidraw's per-element `version` already tells which
  elements an edit touched.

## 4. What a person's edit touches

[edit.mjs](edit.mjs) drives Excalidraw's own UI in headless Chromium: it drags a shape, and on a fresh load
double-clicks its label, selects all and types. It then writes the change to a copy of the board and reloads it.

| board | edit | elements Excalidraw touched | files written, A | files written, B | after reload |
|---|---|---|---|---|---|
| 1, "Review" (label, 2 arrows) | drag 150px down | 4 (box, label, 2 arrows) | **4**: box, label, both arrows | **1**: the box | A exact; B arrows' far ends re-aim, ≤15px |
| 1, "Review" | rename label | 1 (label) | 1: the label file | 1: the box file | exact |
| 2, "Load balancer" (in the Edge group) | drag 120px right | 18 (the whole group moves, plus every arrow into it) | **18** | **5**: the group's box, title and nodes | A exact; B ≤11px on 10 arrows |
| 2, "Load balancer" | rename (two double-clicks: the first enters the group) | 1 | 1 | 1 | exact |

- The unit of attribution is the shape in B and the shape plus everything attached in A. Dragging a box in A
  rewrites its arrows' files, so the author's attribution on those arrows passes to the person, and an agent's
  concurrent restyle of one of those arrows conflicts with a drag it never touched. B has neither problem.
- Moving any member of a grouped node moves the whole group in Excalidraw, in both formats, so grouping costs
  attribution. The guide could advise grouping only what a person should move as one.
- B's reload drift is Excalidraw's routing against the page's. After a drag, Excalidraw re-aims only the moved
  end; on reload the page re-routes both ends toward the centres. The page can remove the difference by re-routing
  the dragged shape's arrows in memory after a person's drag, which writes nothing, since bound geometry is never in
  a file.
- An arrow label's stored `x`, `y` go stale when its arrow moves, but Excalidraw draws the label at the arrow's
  midpoint anyway (seen in the [moved](shots/A-2-opus.moved.png) and
  [reloaded](shots/A-2-opus.moved-reloaded.png) views). So in A a stale label position is invisible but is still
  written.

## 5. Revising a board another agent drew

A fresh Opus agent got the guide, a listing of paths with byte sizes, and one request: insert "Rate limiter"
between Load balancer and API gateway, and restyle the Data group with dashed nodes on a grey box. It wrote a read
plan before reading any element file, and edited a copy of the Opus-authored board 2.

| | A ([after](shots/A-2-opus-rev.A-raw.png)) | B ([after](shots/B-2-opus-rev.B.png)) |
|---|---|---|
| opened correctly | yes, clean | yes, clean |
| read | 10 files in full plus 4 grepped; its scripts then read **every** file, for geometry and for the `index` keys | 27 of 50 files (20 planned, 7 more for nearby nodes' positions) |
| changed / added / deleted | 16 / 4 / 1. It moved the gateway 340px to make room, so the gateway's 4 arrows and a label changed | 6 / 3 / 1. The new node fitted in the existing gap, and nothing else moved |
| listing enough to plan? | no: free space and group membership needed geometry, and a new element needs `index` keys between existing ones | yes, with readable ids |
| net tokens | 24.6k | 13.2k |

The B board happened to have room for the new node, so the gap in files changed is partly layout luck. The gap in
what had to be read is not: in A, any insertion needs every element's `index`. In B, a moved node's arrows follow
for free, while in A the agent recomputes each one by hand. A listing of path and size is enough to plan a read when
ids are readable. A listing that also gave each element's type, label and group would let an agent plan from it
alone, and the store's listing could carry that cheaply.

## What the guide and the loader must do for this to hold

**The guide (B)** must give:
- the file layout and that the file name is the id;
- each element type's short form;
- the rule that bound arrows carry no coordinates;
- the layout section: text-width estimate, grid spacing, group backgrounds at `z: -1`, frames fully containing
  their members;
- the answers listed in §1: label on a bent arrow, `via` exit direction, `textAlign` as the anchor of a free text,
  label colour, and the guidance on revising.

**The loader (B)** must:
- **Expand deterministically:** ids from file names; seeds and nonces from a hash; constant `version` and
  `updated`; order by (`z`, path) with each label straight after its container; text measured only after the
  board's font faces have loaded.
- **Fit and route:** fit each label into its shape, growing the shape if needed; route bound arrows from the final
  shape geometry, exits toward the neighbouring point, focus 0, gap 5; fit a frame around all its members,
  lines included.
- **Never drop silently:** report a broken reference or an unknown type and keep the rest of the board.
- **Write a patch, not a serialisation:** a file is written only for fields changed since load, patched onto the
  file's JSON, and a label's change lands in its container's file.
- **Re-route after a drag:** re-route a dragged shape's arrows in memory, so what the person sees is what a reload
  shows.

The expander, router and compactor here come to about 300 lines on top of Excalidraw's public API
(`convertToExcalidrawElements`, `restoreElements`). The dialect is a format the page owns, so it needs a version:
a change to Excalidraw's text metrics or to the router changes how existing boards render.

## What would still need page code on the machine

Nothing is needed for an acceptable board. Code on the machine would add:
- **Seeing the result.** No author could render its board, and every flaw found was one a look would catch:
  crossings, labels on borders, crowded short arrows. Render, screenshot and check — the generalised
  `app_screenshot` and `app_check` of §12, running the page headless on the machine (U3) — is the one thing that
  would turn "acceptable" into "correct". It needs the page running with no window.
- **Layout as a tool** (`document` scope): auto-layout, or "insert between and reflow". These are judgement-heavy
  edits that an agent does today by arithmetic on coordinates. They also need the page on the machine, under the
  session's actor.
- **Exact text metrics** only if the agent must fit a box tightly. Estimates were enough every time, because the
  page grows a shape whose label does not fit.

## Caveats

- One author per cell and no repeats, so "12/12" says that the floor is reachable, not that it holds at a measured
  rate.
- The authors are Claude Code subagents. They carry this repo's CLAUDE.md context but were told to read nothing but
  their guide, and the tasks name no other file.
- The grades are my reading of each screenshot, beside the checks.
- The page here is a spike loader, not the Whiteboard app. Comments, view tools and the store's client module were
  not exercised.

---

## Appendix A: guide, format A (as given to the authors)

## Whiteboard: writing a board (format A, Excalidraw elements)

A Whiteboard board is a document made of files. Each file is one element of an Excalidraw (0.18) scene, as a JSON
object, at `elements/<id>.json`. You draw by writing these files; the person opens the board in MAWS, whose page
loads every file into Excalidraw. The page does not change your files. When it loads them it only re-measures text
(so a label's width and height need not be exact) and re-centres a container's label in it, growing the container if
the text does not fit; everything else is drawn exactly as you wrote it, so the geometry, the bindings and the order
are yours to get right.

### Files

- One element per file, `elements/<id>.json`. `<id>` is the element's `id` field, letters, digits, `-` and `_`
  only, unique in the board. Choose readable ids (`api-gateway`, `api-gateway-label`, `gw-to-auth`).
- Every field listed below is required in every element; write them all, with the values shown unless you mean
  otherwise.

### Fields of every element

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

### Text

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

### A label inside a shape

A label is a separate text element bound to its container, both ways:

- The text has `"containerId": "<container id>"`, `"textAlign": "center"`, `"verticalAlign": "middle"`, and is
  centred in the container: `x = container.x + (container.width - width) / 2`,
  `y = container.y + (container.height - height) / 2`.
- The container lists it: `"boundElements": [{ "type": "text", "id": "<text id>" }]` (with its arrows after it).
- Its `strokeColor` is the text colour; its `index` comes after its container's.

### Arrows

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

### Lines

A `line` is an arrow without bindings or heads: `points`, `width`, `height` as for arrows, `"startBinding": null`,
`"endBinding": null`, `"startArrowhead": null`, `"endArrowhead": null`, `"lastCommittedPoint": null`.

### Frames

A frame is a titled region: `{ "type": "frame", "name": "Login sequence", "x", "y", "width", "height",
"roundness": null, ... }`. Its title is drawn above its top-left corner. Elements inside it carry
`"frameId": "<frame id>"` and must lie wholly inside its box: what sticks out is cut off. Give the frame the lowest
`index`.

### Laying out a board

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

### Before you finish

Check every file: valid JSON, all fields present, ids unique and equal to the file names, every `containerId`,
`elementId` and `frameId` naming an element that exists, every binding listed on both sides, every `index`
distinct, and every bound arrow end 5px outside its shape.

## Appendix B: guide, format B (as given to the authors)

## Whiteboard: writing a board (format B, sketch files)

A Whiteboard board is a document made of files. Each file is one element, as a short JSON object, at
`elements/<id>.json`. You draw by writing these files; the person opens the board in MAWS, whose page expands them
into a full Excalidraw scene when it loads: it measures text, wraps and centres each label inside its shape (making
the shape taller if the label does not fit), and draws every attached arrow from shape to shape. It never writes what
it worked out back into your files. Write only what you mean; leave out anything the page works out.

### Files

- One element per file, `elements/<id>.json`. The file name is the element's id: letters, digits, `-` and `_` only,
  unique in the board. Choose readable ids (`api-gateway`, `gw-to-auth`). Do not write an `id` field.
- Other elements refer to an element by this id.

### Shapes

```json
{ "type": "rectangle", "x": 100, "y": 80, "width": 180, "height": 70,
  "label": { "text": "Auth service" }, "backgroundColor": "#a5d8ff" }
```

- `type`: `rectangle`, `ellipse` or `diamond`. `x`, `y` is the top-left corner.
- `label` (optional): `{ "text": "...", "fontSize": 20, "textAlign": "center", "verticalAlign": "middle" }`; only
  `text` is required. The page wraps it to the shape's width and centres it. Put `\n` in the text to force a break.

### Text

```json
{ "type": "text", "x": 120, "y": 40, "text": "Payments tier", "fontSize": 28 }
```

- Free text, not attached to anything. `x`, `y` is the top-left corner of the text; the page measures its size.
- `fontSize`: 16 small, 20 normal (default), 28 large, 36 title. `fontFamily`: `5` hand-drawn (default), `6` plain
  sans, `8` monospace. `textAlign`: `left` (default), `center`, `right`.

### Arrows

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

### Lines

```json
{ "type": "line", "x": 200, "y": 150, "points": [[0, 0], [0, 400]], "strokeStyle": "dashed" }
```

A line is drawn through its points (relative to `x`, `y`, the first `[0, 0]`). Arrows cannot attach to lines.

### Frames

```json
{ "type": "frame", "name": "Login sequence", "x": 0, "y": 0, "width": 1200, "height": 800 }
```

A frame is a titled region; its name is drawn above its top-left corner. An element inside it says so with
`"frameId": "<frame id>"`, and must lie wholly inside the frame's box: what sticks out is cut off. Leave out the
frame's `x`, `y`, `width` and `height` to have it fit around its members with a 20px margin.

### Style, groups and order (all optional, on any element)

- `strokeColor` (default `#1e1e1e`), `backgroundColor` (default `transparent`), `fillStyle` (`solid` default,
  `hachure`, `cross-hatch`), `strokeWidth` (`1`, `2` default, `4`), `strokeStyle` (`solid` default, `dashed`,
  `dotted`), `roughness` (`0` neat, `1` default hand-drawn, `2` sketchy), `opacity` (0 to 100), `roundness`
  (`null` for sharp corners; shapes and arrows are rounded by default).
- `groupIds`: `["tier-services"]`. Elements sharing a string are selected and moved together.
- `z`: the drawing order, a number (default `0`); lower is drawn first, under the rest; equal values are drawn in
  order of file name. Give a group's background box `"z": -1` so it is drawn under its members.

### Laying out a board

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

### Before you finish

Check every file: valid JSON, every `start`, `end` and `frameId` naming an element's file that exists, every label
short enough for its shape, and every element of a frame inside it.
