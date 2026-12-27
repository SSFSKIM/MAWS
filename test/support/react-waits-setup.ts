// The setup of the projects that render React (vitest.config.ts's `compiled`): how long Testing Library's `waitFor` and
// `findBy…` wait. A component's lazy part is first loaded inside the case that mounts it, and without a restored module
// cache its transform queues behind every other worker's, past Testing Library's own 1 s. A wait ends when its condition
// holds, so a longer one costs a passing case nothing; one that never holds still fails, inside the case's own time.
import { configure } from '@testing-library/react';

configure({ asyncUtilTimeout: 4_000 });
