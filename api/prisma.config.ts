import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7.10.1's real PrismaConfig type (node_modules/@prisma/config) has
// no `migrate` field and no adapter hook at all -- the CLI's migrate/
// introspect commands talk to the database directly via `datasource.url`
// (a plain connection string), never through a JS driver adapter. The
// `@prisma/adapter-pg` driver adapter is purely an application-runtime
// concern: it's wired up where the generated PrismaClient is actually
// constructed (api/src/prisma/prisma.service.ts, prisma/seed.ts), not
// here. An earlier version of this file passed a `migrate.adapter` key
// that doesn't exist on PrismaConfig -- a real `tsc` type error, not a
// stale-types false positive -- which worked only because it was dead
// config the CLI silently ignored. Removed; verified identical
// `prisma migrate status` output (schema up to date, same datasource)
// before and after.
const connectionString = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: connectionString },
});
