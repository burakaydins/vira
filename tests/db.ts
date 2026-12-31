import { sql } from 'drizzle-orm';
import { db } from '../src/db/client';
import { teams } from '../src/db/schema';
import { seal } from '../src/lib/crypto';

export async function resetDb() {
  if (!process.env.DATABASE_URL?.endsWith('_test')) throw new Error('test veritabanı değil');
  await db.execute(
    sql`TRUNCATE teams, members, jobs, threads, actions, usage, sessions, connections, github_app, github_users, mcp_servers, personal_accounts RESTART IDENTITY`,
  );
}

export async function seedTeam(over: Partial<typeof teams.$inferInsert> = {}) {
  const id = over.id ?? 'T1';
  await db.insert(teams).values({
    id,
    name: 'Ekip',
    botToken: seal('xoxb-test', `team:${id}:bot`),
    anthropicKey: seal('sk-test', `team:${id}:anthropic`),
    model: 'test-model',
    inputUsdPerMTok: 4,
    outputUsdPerMTok: 20,
    cacheReadUsdPerMTok: 0.2,
    monthlyLimitUsd: 10,
    ...over,
  });
}
