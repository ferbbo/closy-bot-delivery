import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // The owner of the tables. The api and worker processes use DATABASE_URL, a role that owns nothing.
  datasource: { url: process.env.DATABASE_MIGRATION_URL ?? '' },
});
