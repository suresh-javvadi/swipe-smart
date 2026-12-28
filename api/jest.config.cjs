/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  // Concurrency specs need a real reachable throwaway Postgres database
  // (see jest.concurrency.config.cjs / `npm run test:concurrency`) and must
  // never run as part of the default, DB-free `npm test`.
  testPathIgnorePatterns: ['\\.concurrency\\.spec\\.ts$'],
  moduleFileExtensions: ['js', 'json', 'ts'],
};
