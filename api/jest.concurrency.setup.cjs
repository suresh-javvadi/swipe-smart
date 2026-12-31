// Runs before each real-PostgreSQL spec. Whatever a spec starts, including
// the whole Nest app, it can only ever reach the throwaway database.
const url = process.env.CONCURRENCY_TEST_DATABASE_URL ?? 'postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test';
if (!new URL(url).pathname.endsWith('_test')) throw new Error('Refusing to run against a database whose name does not end in _test');
process.env.DATABASE_URL = url;
process.env.CORS_ORIGIN = 'http://app.test';
delete process.env.COOKIE_SECURE;
delete process.env.ALLOW_LOCAL_NETWORK;
