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
