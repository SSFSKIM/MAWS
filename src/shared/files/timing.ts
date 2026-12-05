// The directory watch's two clocks, shared by the renderer's Files store, mawsd's watch table and the load scene
// (perf-under-load, board 951, DL-48): the scene waits out both after hiding the panel, so its window starts once no
// released watch is still listed.

// A released watch is given back this long after its last holder lets go, so a quick collapse and re-expand does not
// churn main's watcher (src/renderer/src/tools/code/files/store.ts).
export const WATCH_GRACE_MS = 5000;

// The listing's period: a readdir and an lstat per entry of each directory some window holds (a tree's expanded folders
// and an open file's), and nothing while none is held (src/services/files/watch.ts).
export const LIST_MS = 2000;
