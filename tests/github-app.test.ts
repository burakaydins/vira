import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { githubAppConfig } from '../src/db/schema';
import { appManifest, githubApp, registerGithubApp } from '../src/lib/connect/github-app';
import { installTeam, startSession } from '../src/lib/teams';
import { GET as setup } from '../src/app/github/setup/route';
import { GET as callback } from '../src/app/github/setup/callback/route';
import { resetDb } from './db';

const boss = { teamId: 'T1', userId: 'U1' };
const conversion = { id: 42, slug: 'vira-x', client_id: 'Iv1', client_secret: 'gizli.+secret', pem: 'PEM-ICERIGI' };
let calls: string[] = [];

beforeEach(async () => {
  await resetDb();
  for (const k of ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY']) delete process.env[k];
  Object.assign(process.env, {
    PUBLIC_URL: 'https://vira.test', DEFAULT_MODEL: 'm',
    DEFAULT_INPUT_USD_PER_MTOK: '1', DEFAULT_OUTPUT_USD_PER_MTOK: '1', DEFAULT_CACHE_READ_USD_PER_MTOK: '1',
  });
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U1' });
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    calls.push(String(input));
    return new Response(JSON.stringify(conversion), { status: 201 });
  }));
});

test('manifest en dar izinleri ister ve herkese kapalıdır', () => {
  expect(appManifest('https://vira.test')).toMatchObject({
    public: false,
    request_oauth_on_install: true,
    redirect_url: 'https://vira.test/github/setup/callback',
    callback_urls: ['https://vira.test/github/callback'],
    default_permissions: { contents: 'write', pull_requests: 'write', checks: 'read', issues: 'write', metadata: 'read', members: 'read' },
  });
});

test('GitHub’ın verdiği anahtarlar şifreli saklanır', async () => {
  expect(await githubApp()).toBeNull();
  await registerGithubApp(boss, 'kod/1');
  expect(calls).toEqual(['https://api.github.com/app-manifests/kod%2F1/conversions']);
  expect(await githubApp()).toEqual({ id: '42', slug: 'vira-x', clientId: 'Iv1', clientSecret: 'gizli.+secret', privateKey: 'PEM-ICERIGI' });
  const stored = JSON.stringify(await db.select().from(githubAppConfig));
  expect(stored).not.toContain('gizli');
  expect(stored).not.toContain('PEM-ICERIGI');
});

test('yönetici olmayan kuramaz; kurulu uygulamanın üstüne yazılmaz', async () => {
  await expect(registerGithubApp({ teamId: 'T1', userId: 'U9' }, 'k')).rejects.toThrow();
  await registerGithubApp(boss, 'k');
  await expect(registerGithubApp(boss, 'k2')).rejects.toThrow();
  expect(calls).toHaveLength(1);
});

test('.env yalnız eksiksizse kullanılır', async () => {
  Object.assign(process.env, { GITHUB_APP_ID: '7', GITHUB_APP_SLUG: 'env', GITHUB_CLIENT_ID: 'c' });
  expect(await githubApp()).toBeNull();
  Object.assign(process.env, { GITHUB_CLIENT_SECRET: 's', GITHUB_APP_PRIVATE_KEY: 'a\\nb' });
  expect(await githubApp()).toMatchObject({ id: '7', slug: 'env', privateKey: 'a\nb' });
});

test('kurulum sayfası yalnız yöneticiye açılır ve dönüşte state denetlenir', async () => {
  const get = (path: string, cookie = '') => new Request(`https://vira.test${path}`, { headers: { cookie } });
  expect((await setup(get('/github/setup'))).headers.get('location')).toContain('/giris');

  const session = `vira_session=${await startSession(boss)}`;
  const page = await setup(get('/github/setup', session));
  const state = /vira_gh_setup=([a-f0-9]+)/.exec(page.headers.get('set-cookie')!)![1];
  const html = await page.text();
  expect(html).toContain(`https://github.com/settings/apps/new?state=${state}`);
  expect(html).toContain('&quot;issues&quot;:&quot;write&quot;');

  const bad = await callback(get('/github/setup/callback?code=k&state=yanlis', `${session}; vira_gh_setup=${state}`));
  expect(bad.headers.get('location')).toContain('hata=github');
  expect(calls).toHaveLength(0);
  const good = await callback(get(`/github/setup/callback?code=k&state=${state}`, `${session}; vira_gh_setup=${state}`));
  expect(good.headers.get('location')).toBe('https://vira.test/github/connect');
  expect(await githubApp()).not.toBeNull();
});
