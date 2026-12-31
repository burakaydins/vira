import { eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { connections, members, personalAccounts } from '../src/db/schema';
import { open, seal } from '../src/lib/crypto';
import { chooseResources, finishTeamOAuth, startTeamOAuth } from '../src/lib/connect/oauth';
import { confirmPersonal, personalLinkUrl } from '../src/lib/connect/personal';
import { finishRaindrop, startRaindrop } from '../src/lib/connect/personal-oauth';
import { gitlabProvider } from '../src/lib/tools/gitlab';
import { jiraProvider } from '../src/lib/tools/jira';
import { readingProvider } from '../src/lib/tools/reading';
import { trelloProvider } from '../src/lib/tools/trello';
import { resetDb, seedTeam } from './db';

process.env.PUBLIC_URL = 'https://vira.test';
const boss = { teamId: 'T1', userId: 'U1' };
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'D1' };
const calls: { method: string; url: string; auth: string; body?: any }[] = [];
let answers: Record<string, unknown> = {};

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  calls.length = 0;
  answers = {};
  Object.assign(process.env, {
    TRELLO_API_KEY: 'trello-key', GITLAB_CLIENT_ID: 'gl-id', GITLAB_CLIENT_SECRET: 'gl-sec',
    JIRA_CLIENT_ID: 'jr-id', JIRA_CLIENT_SECRET: 'jr-sec', RAINDROP_CLIENT_ID: 'rd-id', RAINDROP_CLIENT_SECRET: 'rd-sec',
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({ method, url: url.toString(), auth: new Headers(init?.headers).get('authorization') ?? '', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${url.origin}${url.pathname}`;
    return key in answers ? new Response(JSON.stringify(answers[key])) : new Response('{}', { status: 401 });
  }));
});

const stateOf = (url: string) => new URL(url).searchParams.get('state')!;
const stored = async (kind: 'gitlab' | 'jira' | 'trello') =>
  (await db.select().from(connections).where(eq(connections.kind, kind)))[0];

test('GitLab: tek tık, seçim yapılmadan hiçbir araç yok, süresi dolan anahtar yenilenir', async () => {
  const { url, cookie } = await startTeamOAuth(boss, 'gitlab');
  expect(url).toContain('https://gitlab.com/oauth/authorize?');
  expect(new URL(url).searchParams.get('redirect_uri')).toBe('https://vira.test/baglanti/gitlab/geri');
  answers['POST https://gitlab.com/oauth/token'] = { access_token: 'a1', refresh_token: 'r1', expires_in: 1 };
  answers['GET https://gitlab.com/api/v4/projects'] = [{ path_with_namespace: 'ekip/app' }, { path_with_namespace: 'ekip/gizli' }];
  await finishTeamOAuth(boss, cookie, stateOf(url), 'kod');
  expect((await stored('gitlab')).secret).not.toContain('a1');
  expect(await gitlabProvider(ctx)).toEqual([]);

  await expect(chooseResources(boss, 'gitlab', ['baska/proje'])).rejects.toThrow();
  await chooseResources(boss, 'gitlab', ['ekip/app']);
  answers['POST https://gitlab.com/oauth/token'] = { access_token: 'a2', refresh_token: 'r2', expires_in: 7200 };
  answers['GET https://gitlab.com/api/v4/projects/ekip%2Fapp/issues'] = [];
  const search = (await gitlabProvider(ctx)).find((t) => t.name === 'gitlab_search_issues')!;
  await search.run({ project: 'ekip/app', query: '' } as never, ctx);
  await search.run({ project: 'ekip/app', query: '' } as never, ctx);
  expect(calls.filter((c) => c.body?.grant_type === 'refresh_token')).toHaveLength(1);
  expect(calls.at(-1)!.auth).toBe('Bearer a2');
});

test('yanlış ya da başkasının durum değeriyle geri dönüş reddedilir', async () => {
  const { cookie, url } = await startTeamOAuth(boss, 'gitlab');
  await expect(finishTeamOAuth(boss, cookie, 'uydurma', 'kod')).rejects.toThrow();
  await expect(finishTeamOAuth(boss, undefined, stateOf(url), 'kod')).rejects.toThrow();
  await expect(finishTeamOAuth({ teamId: 'T1', userId: 'U2' }, cookie, stateOf(url), 'kod')).rejects.toThrow();
  expect(calls).toEqual([]);
});

test('Jira: tek tık, istekler Atlassian kapısından gider', async () => {
  const { url, cookie } = await startTeamOAuth(boss, 'jira');
  expect(url).toContain('https://auth.atlassian.com/authorize?');
  expect(new URL(url).searchParams.get('scope')).toContain('offline_access');
  answers['POST https://auth.atlassian.com/oauth/token'] = { access_token: 'j1', refresh_token: 'jr1', expires_in: 3600 };
  answers['GET https://api.atlassian.com/oauth/token/accessible-resources'] = [{ id: 'bulut1', url: 'https://ekip.atlassian.net', scopes: ['read:jira-work'] }];
  answers['GET https://api.atlassian.com/ex/jira/bulut1/rest/api/3/project/search'] = { values: [{ key: 'IOS', name: 'iOS' }] };
  await finishTeamOAuth(boss, cookie, stateOf(url), 'kod');
  await chooseResources(boss, 'jira', ['IOS']);
  answers['POST https://api.atlassian.com/ex/jira/bulut1/rest/api/3/search/jql'] = { issues: [] };
  const search = (await jiraProvider(ctx)).find((t) => t.name === 'jira_search')!;
  await search.run({ query: '' } as never, ctx);
  expect(calls.at(-1)!.auth).toBe('Bearer j1');
});

test('Trello: izin sayfasından dönen anahtarla bağlanır', async () => {
  const { url, cookie } = await startTeamOAuth(boss, 'trello');
  const q = new URL(url).searchParams;
  expect(q.get('key')).toBe('trello-key');
  expect(q.get('callback_method')).toBe('fragment');
  expect(q.get('scope')).toBe('read,write');
  const back = new URL(q.get('return_url')!);
  expect(back.pathname).toBe('/baglanti/trello/geri');
  answers['GET https://api.trello.com/1/members/me/boards'] = [{ id: 'board0001', name: 'Vira deneme' }];
  await finishTeamOAuth(boss, cookie, back.searchParams.get('state')!, 'trello-token');
  expect(await trelloProvider(ctx)).toEqual([]);
  await chooseResources(boss, 'trello', ['board0001']);
  expect((await trelloProvider(ctx)).length).toBeGreaterThan(0);
  const row = await stored('trello');
  expect(JSON.parse(open(row.secret, 'team:T1:trello'))).toEqual({ key: 'trello-key', token: 'trello-token' });
});

test('Raindrop: tek tık yine Slack koduyla onaylanır', async () => {
  const link = new URL(await personalLinkUrl('T1', 'U1')).searchParams.get('k')!;
  const { url, cookie } = await startRaindrop(link);
  expect(url).toContain('https://raindrop.io/oauth/authorize?');
  answers['POST https://api.raindrop.io/v1/oauth/access_token'] = { access_token: 'rd1', refresh_token: 'rdr', expires_in: 1 };
  const code = await finishRaindrop(cookie, stateOf(url), 'kod');
  expect(await readingProvider(ctx)).toEqual([]);
  expect(await confirmPersonal('T1', 'U1', code)).toBe(true);
  expect(JSON.stringify((await db.select().from(personalAccounts))[0])).not.toContain('rd1');

  answers['POST https://api.raindrop.io/v1/oauth/access_token'] = { access_token: 'rd2', expires_in: 1_209_600 };
  answers['GET https://api.raindrop.io/rest/v1/raindrops/0'] = { items: [{ title: 'Kayıt', link: 'https://ornek/2' }] };
  const saved = (await readingProvider(ctx)).find((t) => t.name === 'reading_search')!;
  expect(await saved.run({ query: '' } as never, ctx)).toContain('Kayıt');
  expect(calls.at(-1)!.auth).toBe('Bearer rd2');
});

const gitlabConnected = async (projects: string[]) => {
  const { url, cookie } = await startTeamOAuth(boss, 'gitlab');
  answers['POST https://gitlab.com/oauth/token'] = { access_token: 'a1', refresh_token: 'r1', expires_in: 7200 };
  answers['GET https://gitlab.com/api/v4/projects'] = projects.map((p) => ({ path_with_namespace: p }));
  await finishTeamOAuth(boss, cookie, stateOf(url), 'kod');
};

test('izin yenilenince hâlâ erişilebilen seçimler korunur', async () => {
  await gitlabConnected(['ekip/app', 'ekip/eski']);
  await chooseResources(boss, 'gitlab', ['ekip/app', 'ekip/eski']);
  await gitlabConnected(['ekip/app', 'ekip/yeni']);
  expect((await stored('gitlab')).config.projects).toEqual(['ekip/app']);
});

test('seçim kaydetmek anahtara dokunmaz (arada yenilenen anahtar ezilmesin)', async () => {
  await gitlabConnected(['ekip/app']);
  const before = (await stored('gitlab')).secret;
  await chooseResources(boss, 'gitlab', ['ekip/app']);
  expect((await stored('gitlab')).secret).toBe(before);
});

test('Raindrop yenilemesi reddedilirse anlaşılır hata döner', async () => {
  const link = new URL(await personalLinkUrl('T1', 'U1')).searchParams.get('k')!;
  const { url, cookie } = await startRaindrop(link);
  answers['POST https://api.raindrop.io/v1/oauth/access_token'] = { access_token: 'rd1', refresh_token: 'rdr', expires_in: 1 };
  await confirmPersonal('T1', 'U1', await finishRaindrop(cookie, stateOf(url), 'kod'));
  answers = {};
  const saved = (await readingProvider(ctx)).find((t) => t.name === 'reading_search')!;
  await expect(saved.run({ query: '' } as never, ctx)).rejects.toThrow('yeniden bağla');
});
