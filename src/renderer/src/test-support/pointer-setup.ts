// Every happy-dom project's setup (board 939): a tip arms only for a pointer that moved, judged against the last
// position the document saw (ui/pointer-movement.ts), which a case's cleanup leaves in place; each case starts with
// none, as a pointer that has just come into the window.
import { beforeEach } from 'vitest';
import { forgetPointerPosition } from '../ui/pointer-movement';

beforeEach(forgetPointerPosition);
