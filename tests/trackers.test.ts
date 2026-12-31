import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { connections, members } from '../src/db/schema';
import { connectGitlab, connectJira, connectTrello } from '../src/lib/connect/trackers';
import { gitlabProvider } from '../src/lib/tools/gitlab';
import { jiraProvider } from '../src/lib/tools/jira';
import { trelloProvider } from '../src/lib/tools/trello';
import { resetDb, seedTeam } from './db';

const boss = { teamId: 'T1', userId: 'U1' };
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1' };
const calls: { method: string; url: string; body?: any; auth: string }[] = [];
let answers: Record<string, unknown> = {};

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  calls.length = 0;
  answers = {};
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const h = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? 'GET', url: url.toString(), auth: h.get('authorization') ?? h.get('private-token') ?? '',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const key = `${init?.method ?? 'GET'} ${url.origin}${url.pathname}`;
    return key in answers ? new Response(JSON.stringify(answers[key])) : new Response('{}', { status: 404 });
  }));
});

const pick = async (provider: typeof jiraProvider, name: string) => (await provider(ctx)).find((t) => t.name === name)!;
const run = async (provider: typeof jiraProvider, name: string, input: object) => {
  const t = await pick(provider, name);
  return t.run(t.schema.parse(input), ctx);
};

const JIRA = 'https://ekip.atlassian.net/rest/api/3';
const jira = async () => {
  answers[`GET ${JIRA}/project/APP`] = { key: 'APP' };
  await connectJira(boss, { site: 'https://ekip.atlassian.net/', email: 'a@b.c', token: 'jira-gizli', projects: 'app' });
};

test('Jira: anahtar şifreli saklanır, araçlar yalnız bağlıyken vardır', async () => {
  expect(await jiraProvider(ctx)).toEqual([]);
  await jira();
  const [row] = await db.select().from(connections);
  expect(JSON.stringify(row)).not.toContain('jira-gizli');
  expect(row.config).toEqual({ site: 'https://ekip.atlassian.net', email: 'a@b.c', projects: ['APP'] });
});

test('Jira: yalnız atlassian.net adresi kabul edilir', async () => {
  for (const site of ['https://kotu.example.com', 'http://ekip.atlassian.net', 'https://ekip.atlassian.net.kotu.com', 'https://127.0.0.1'])
    await expect(connectJira(boss, { site, email: 'a@b.c', token: 't', projects: 'APP' })).rejects.toThrow();
  expect(calls).toHaveLength(0);
});

test('Jira: arama seçili projelerle sınırlı, izinsiz proje okunamaz ve yazılamaz', async () => {
  await jira();
  answers[`POST ${JIRA}/search/jql`] = { issues: [{ key: 'APP-1', fields: { summary: 'Çökme', status: { name: 'Açık' } } }] };
  expect(await run(jiraProvider, 'jira_search', { query: 'çök" OR project = X' })).toContain('APP-1');
  const jql = calls.at(-1)!.body.jql;
  expect(jql).toContain('project in ("APP")');
  expect(jql).toContain('text ~ "çök\\" OR project = X"');
  await expect(run(jiraProvider, 'jira_read', { key: 'SIR-1' })).rejects.toThrow();
  await expect(run(jiraProvider, 'jira_create', { project: 'SIR', title: 't', body: '' })).rejects.toThrow();
  expect((await pick(jiraProvider, 'jira_create')).kind).toBe('write');
  expect((await pick(jiraProvider, 'jira_comment')).kind).toBe('write');
  answers[`POST ${JIRA}/issue`] = { key: 'APP-2' };
  expect(await run(jiraProvider, 'jira_create', { project: 'APP', title: 'Yeni', body: 'a\nb' })).toContain('APP-2');
  expect(calls.at(-1)!.body.fields.description.content).toHaveLength(2);
});

const TRELLO = 'https://api.trello.com/1';
test('Trello: yalnız seçili panodaki kartlara ulaşılır', async () => {
  answers[`GET ${TRELLO}/members/me/boards`] = [{ id: 'board0001', name: 'iOS' }, { id: 'board0002', name: 'Gizli' }];
  await connectTrello(boss, { key: 'k', token: 'trello-gizli', boards: 'ios' });
  answers[`GET ${TRELLO}/cards/card00001`] = { id: 'card00001', idBoard: 'board0002', name: 'sır', desc: '' };
  await expect(run(trelloProvider, 'trello_read', { card: 'card00001' })).rejects.toThrow();
  await expect(run(trelloProvider, 'trello_comment', { card: 'card00001', text: 'x' })).rejects.toThrow();
  expect(calls.every((c) => !c.url.includes('trello-gizli'))).toBe(true);
  answers[`GET ${TRELLO}/lists/list00001`] = { id: 'list00001', idBoard: 'board0001', name: 'Yapılacak' };
  answers[`POST ${TRELLO}/cards`] = { shortUrl: 'https://trello.com/c/abc' };
  expect((await pick(trelloProvider, 'trello_create')).kind).toBe('write');
  expect(await run(trelloProvider, 'trello_create', { list: 'list00001', title: 'Kart', body: '' })).toContain('trello.com/c/abc');
});

test('Trello: yanlış pano adı, reddedilen anahtardan ayrı bildirilir', async () => {
  answers[`GET ${TRELLO}/members/me/boards`] = [{ id: 'board0001', name: 'iOS' }];
  await expect(connectTrello(boss, { key: 'k', token: 't', boards: 'yok' })).rejects.toMatchObject({ code: 'trellopano' });
});

const GL = 'https://gitlab.com/api/v4';
test('GitLab: yalnız seçili projeler; yazma onaylı', async () => {
  answers[`GET ${GL}/projects/ekip%2Fapp`] = { path_with_namespace: 'ekip/app' };
  await connectGitlab(boss, { token: 'glpat-gizli', projects: 'ekip/app' });
  answers[`GET ${GL}/projects/ekip%2Fapp/repository/tree`] = [{ name: 'Sources', type: 'tree' }];
  expect(await run(gitlabProvider, 'gitlab_read_file', { project: 'Ekip/App', path: '' })).toBe('Sources/');
  await expect(run(gitlabProvider, 'gitlab_read_file', { project: 'baska/proje', path: '' })).rejects.toThrow('açılmamış');
  expect((await pick(gitlabProvider, 'gitlab_create_issue')).kind).toBe('write');
  answers[`POST ${GL}/projects/ekip%2Fapp/issues`] = { web_url: 'https://gitlab.com/ekip/app/-/issues/1' };
  expect(await run(gitlabProvider, 'gitlab_create_issue', { project: 'ekip/app', title: 't', body: '' })).toContain('/issues/1');
});

test('yönetici olmayan bağlayamaz; reddedilen anahtar saklanmaz', async () => {
  await expect(connectGitlab({ teamId: 'T1', userId: 'U9' }, { token: 't', projects: 'a/b' })).rejects.toThrow();
  await expect(connectGitlab(boss, { token: 'yanlis', projects: 'a/b' })).rejects.toThrow();
  expect(await db.select().from(connections)).toHaveLength(0);
});
