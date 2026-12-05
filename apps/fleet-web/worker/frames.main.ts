// The frame host's entry (wrangler.frames.jsonc's `main`). The runtime takes every named export of an entry module for
// a handler of its own and refuses anything else, so the entry exports the handler alone and frames.ts keeps its interface.
export { default } from './frames';
