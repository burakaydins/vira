import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { POST as events } from '../src/app/api/slack/events/route';
import { db } from '../src/db/client';
import { actions, connections, jobs, members, sessions, teams, threads, usage } from '../src/db/schema';
import { cleanup, enqueue } from '../src/lib/queue';
import { OtherWorkspaceError, createLoginLink, deleteTeam, installTeam } from '../src/lib/teams';
import { resetDb, seedTeam } from './db';

process.env.SLACK_SIGNING_SECRET = 'sir';
process.env.PUBLIC_URL = 'https://vira.test';
beforeEach(resetDb);

const all = [teams, members, jobs, threads, actions, usage, sessions, connections];
const counts = () => Promise.all(all.map(async (t) => (await db.select().from(t)).length));

async function fill(id: string) {
  await seedTeam({ id });
  await db.insert(members).values({ teamId: id, slackUserId: 'U1', isAdmin: true });
  await enqueue({ teamId: id, threadKey: 'C', dedupeKey: `e-${id}`, kind: 'message', payload: {} });
  await db.insert(threads).values({ teamId: id, threadKey: 'C' });
  await db.insert(actions).values({ id: `a-${id}`, teamId: id, threadKey: 'C', requester: 'U1', tool: 't', input: {}, preview: 'p', expiresAt: new Date() });
  await db.insert(usage).values({ teamId: id, costUsd: 1 });
  await createLoginLink(id, 'U1');
  await db.insert(connections).values({ teamId: id, kind: 'github', secret: 's' });
}

test('yalnız yönetici ekibin tüm verisini siler; diğer ekip kalır', async () => {
  await fill('T1');
  await fill('T2');
  await expect(deleteTeam({ teamId: 'T1', userId: 'U9' })).rejects.toMatchObject({ code: 'yetki' });
  await deleteTeam({ teamId: 'T1', userId: 'U1' });
  expect(await counts()).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
});

const post = (event: object) => {
  const raw = JSON.stringify({ type: 'event_callback', team_id: 'T1', event_id: 'E', event });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = 'v0=' + createHmac('sha256', 'sir').update(`v0:${ts}:${raw}`).digest('hex');
  return events(new Request('http://x', { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sig } }));
};

test.each([
  [{ type: 'app_uninstalled' }, 0],
  [{ type: 'tokens_revoked', tokens: { bot: ['B1'] } }, 0],
  [{ type: 'tokens_revoked', tokens: { oauth: ['U1'] } }, 1],
])('%o olayında kalan ekip sayısı %i', async (event, left) => {
  await fill('T1');
  await post(event);
  expect((await db.select().from(teams)).length).toBe(left);
});

test('eski bitmiş işler, süresi dolan oturumlar ve eski onaylar temizlenir', async () => {
  await fill('T1');
  await db.update(jobs).set({ status: 'done', createdAt: sql`now() - interval '31 days'` });
  await enqueue({ teamId: 'T1', threadKey: 'C', dedupeKey: 'yeni', kind: 'message', payload: {} });
  await db.update(sessions).set({ expiresAt: sql`now() - interval '1 minute'` });
  await db.update(actions).set({ expiresAt: sql`now() - interval '31 days'` });
  await cleanup();
  expect((await db.select().from(jobs)).map((j) => j.dedupeKey)).toEqual(['yeni']);
  expect(await db.select().from(sessions)).toHaveLength(0);
  expect(await db.select().from(actions)).toHaveLength(0);
});

test('bir kurulum tek Slack alanına hizmet eder', async () => {
  Object.assign(process.env, { DEFAULT_MODEL: 'm', DEFAULT_INPUT_USD_PER_MTOK: '1', DEFAULT_OUTPUT_USD_PER_MTOK: '1', DEFAULT_CACHE_READ_USD_PER_MTOK: '1' });
  const team = (teamId: string) => installTeam({ teamId, name: teamId, botToken: 'x', installer: 'U1' });
  await team('T1');
  await expect(team('T2')).rejects.toBeInstanceOf(OtherWorkspaceError);
  await team('T1');
  expect((await db.select().from(teams)).map((t) => t.id)).toEqual(['T1']);
  expect(await db.select().from(members)).toHaveLength(1);
});

test('yeniden kurulum silinen ekibi baştan açar', async () => {
  await fill('T1');
  await deleteTeam({ teamId: 'T1', userId: 'U1' });
  Object.assign(process.env, { DEFAULT_MODEL: 'm', DEFAULT_INPUT_USD_PER_MTOK: '1', DEFAULT_OUTPUT_USD_PER_MTOK: '1', DEFAULT_CACHE_READ_USD_PER_MTOK: '1' });
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U2' });
  expect((await db.select().from(members))[0]).toMatchObject({ slackUserId: 'U2', isAdmin: true });
});

test('giriş durum çerezleri https adresinde Secure olur', async () => {
  const { GET: slackInstall } = await import('../src/app/slack/install/route');
  const { GET: githubConnect } = await import('../src/app/github/connect/route');
  Object.assign(process.env, { GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'vira', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's', GITHUB_APP_PRIVATE_KEY: 'k' });
  for (const route of [slackInstall, githubConnect])
    expect((await route()).headers.get('set-cookie')).toContain('; Secure');
});
