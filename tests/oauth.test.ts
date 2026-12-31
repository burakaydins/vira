import { beforeEach, expect, test, vi } from 'vitest';
import { GET as callback } from '../src/app/slack/callback/route';
import { GET as install } from '../src/app/slack/install/route';
import { db } from '../src/db/client';
import { teams } from '../src/db/schema';
import { isAdmin } from '../src/lib/teams';
import { resetDb } from './db';

Object.assign(process.env, {
  PUBLIC_URL: 'https://vira.test', SLACK_CLIENT_ID: 'cid', SLACK_CLIENT_SECRET: 'cs', DEFAULT_MODEL: 'm',
  DEFAULT_INPUT_USD_PER_MTOK: '4', DEFAULT_OUTPUT_USD_PER_MTOK: '20', DEFAULT_CACHE_READ_USD_PER_MTOK: '0.2',
});
beforeEach(async () => {
  await resetDb();
  vi.unstubAllGlobals();
});
const back = (state: string, cookie: string) =>
  callback(new Request(`https://vira.test/slack/callback?code=c&state=${state}`, { headers: { cookie } }));

test('kurulum Slack’e durum çereziyle yönlendirir', async () => {
  const res = await install();
  const url = new URL(res.headers.get('location')!);
  expect(url.host).toBe('slack.com');
  expect(res.headers.get('set-cookie')).toContain(`vira_state=${url.searchParams.get('state')}`);
});

test('durum uymuyorsa kurulum yapılmaz', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect((await back('a', 'vira_state=b')).status).toBe(400);
  expect((await back('', '')).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

test('dönüşte ekip kaydedilir ve kurana oturum açılır', async () => {
  vi.stubGlobal('fetch', vi.fn(async () =>
    Response.json({ ok: true, access_token: 'xoxb', team: { id: 'T1', name: 'E' }, authed_user: { id: 'U1' } })));
  const res = await back('s', 'vira_state=s');
  expect(res.headers.get('location')).toBe('https://vira.test/ayarlar');
  expect(res.headers.get('set-cookie')).toContain('vira_session=');
  expect(await db.select().from(teams)).toHaveLength(1);
  expect(await isAdmin('T1', 'U1')).toBe(true);
});
