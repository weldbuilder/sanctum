// The carried phone tests (packages/phone, from Aerie) are written for node:test. vitest maps that import here and runs them as they are.
import { test, describe, it, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
export { test, describe, it, beforeEach, afterEach };
export const before = beforeAll;
export const after = afterAll;
export default test;
