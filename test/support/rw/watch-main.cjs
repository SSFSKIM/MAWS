/* global module, process, setInterval, clearInterval, setTimeout */
globalThis.__rwReader=module.require('./watch.cjs').observe(module.require('electron'));
// An app launched while its route is cut: its links' changes are recorded from their creation (rig.ts, paired.ts), since
// one asked for its record once its window is up may have taken a channel already.
if (process.env.RW_WATCH_LINKS === '1') {
  let bench;
  Object.defineProperty(globalThis,'__maws_remote_bench',{configurable:true,get:() => bench,set(next) {
    bench = next;
    const met = new Set();
    const watched = globalThis.__rwWatched = new Set(); // the links met before any channel (route.ts, `link`)
    const poll = setInterval(() => {
      for (const {ref,carrier} of next.machines()) if (!met.has(ref)) {
        met.add(ref);
        next.mark(ref);
        if (!carrier) watched.add(ref);
      }
    },5);
    setTimeout(() => clearInterval(poll),60_000).unref();
  }});
}
