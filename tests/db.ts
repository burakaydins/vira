import { sql } from 'drizzle-orm';
import { db } from '../src/db/client';

export async function resetDb() {
  if (!process.env.DATABASE_URL?.endsWith('_test')) throw new Error('test veritabanı değil');
  await db.execute(
    sql`TRUNCATE teams, members, jobs, threads, actions, usage, sessions, connections RESTART IDENTITY`,
  );
}
