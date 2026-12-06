# The board's drawn files

Media the Task Board's B7 suites draw on a card (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M5): a
picture and a recording of about a second, each a few kilobytes. They are generated, not of anything real: FFmpeg's own
test patterns (`smptebars`, `testsrc`), with no audio and no metadata. Unlike the pin's file fixtures (`../set/`, a
signature and a label), these are real media a browser decodes.

| file | what | made with |
|---|---|---|
| `console.png` | PNG, 160 × 90, colour bars | `ffmpeg -f lavfi -i smptebars=size=160x90 -frames:v 1 -map_metadata -1 -fflags +bitexact -flags +bitexact console.png` |
| `run.webm` | WebM (VP8), 160 × 90, 1 s at 10 fps | `ffmpeg -f lavfi -i testsrc=size=160x90:rate=10 -t 1 -c:v libvpx -b:v 40k -an -map_metadata -1 -fflags +bitexact -flags +bitexact run.webm` |
| `run.mp4` | MP4 (H.264 Constrained Baseline, `faststart`), 160 × 90, 1 s at 10 fps | `ffmpeg -f lavfi -i testsrc=size=160x90:rate=10 -t 1 -c:v libx264 -profile:v baseline -pix_fmt yuv420p -b:v 40k -an -movflags +faststart -map_metadata -1 -fflags +bitexact -flags +bitexact run.mp4` |

Made with FFmpeg 9.0.1 (libvpx, libx264 core 165). The hosted Linux browser suite plays the WebM (Playwright's Chromium
has no H.264); the app's Electron groups play the MP4.
