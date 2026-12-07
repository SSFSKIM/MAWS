// Interim, for the page's typecheck alone (tsconfig.json; tsconfig.node.json has Node's own types). H7's
// `src/shared/task-board/copied.ts` names `TaskBody` by a type-only import of `src/shared/task-store/records.ts`, a
// Node module that imports `node:crypto`: erased from the bundle, it still loads that module into a browser program's
// typecheck. This shorthand lets it resolve, and goes once the store's holder moves `TaskBody` to a module with no Node
// import (reported to them at Fleet Web's M7b).
declare module 'node:crypto';
