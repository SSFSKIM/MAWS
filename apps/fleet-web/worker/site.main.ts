// The site Worker's entry (wrangler.site.jsonc's `main`). The runtime takes every named export of an entry module for a
// handler of its own and refuses a constant, so the entry exports the handler alone and site.ts keeps its interface.
export { default } from './site';
