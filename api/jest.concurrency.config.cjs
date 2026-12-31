/** @type {import('jest').Config} */
// Separate from jest.config.cjs on purpose: these specs open real
// connections to a throwaway PostgreSQL database (never `swipesmart`) and
// fire genuinely concurrent requests at it. Run with `npm run
// test:concurrency` after setting CONCURRENCY_TEST_DATABASE_URL -- see
// CLAUDE.md's concurrency note for how to create and migrate that database.
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.concurrency\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  setupFiles: ['<rootDir>/../jest.concurrency.setup.cjs'],
  testTimeout: 30_000,
};
