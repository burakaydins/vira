import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { connections, githubUsers, jobs, members } from '../src/db/schema';
import { confirmGithubUser, pendingGithubUser, githubLinkUrl, githubLinkOwner } from '../src/lib/connect/github-user';
import { codeTools } from '../src/lib/tools/github-code';
import { watchChecks } from '../src/worker/watch';
import { claim } from '../src/lib/queue';
import { fakeSlack } from './fake-slack';
import { resetDb, seedTeam } from './db';

Object.assign(process.env, {
  PUBLIC_URL: 'https://vira.test', GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'vira', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's',
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) as string,
});
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1:100.0' };
const calls: { method: string; path: string; body?: any }[] = [];
let answers: Record<string, unknown> = {};
const b64 = (s: string) => Buffer.from(s).toString('base64');

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1' });
  await db.insert(connections).values({ teamId: 'T1', kind: 'github', secret: 'x', config: { installationId: 5 } });
  calls.length = 0;
  answers = {
    'POST /app/installations/5/access_tokens': { token: 't' },
    'GET /installation/repositories': { repositories: [{ full_name: 'ekip/app', default_branch: 'main' }] },
    'GET /repos/ekip/app': { default_branch: 'main' },
    'GET /repos/ekip/app/collaborators/ayse/permission': { permission: 'write' },
    'GET /repos/ekip/app/git/ref/heads/main': { object: { sha: 'base1' } },
    'GET /repos/ekip/app/git/commits/base1': { tree: { sha: 'tree1' } },
    'GET /repos/ekip/app/contents/Sources/A.swift': { type: 'file', content: b64('bir\niki\nüç\n') },
    'POST /repos/ekip/app/git/trees': { sha: 'tree2' },
    'POST /repos/ekip/app/git/commits': { sha: 'commit2' },
    'POST /repos/ekip/app/git/refs': {},
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    calls.push({ method: init?.method ?? 'GET', path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (!(key in answers)) return new Response('{}', { status: 404 });
    const a = answers[key];
    return a instanceof Response ? a.clone() : new Response(JSON.stringify(a), { status: 200 });
  }));
});

const link = () => db.insert(githubUsers).values({ teamId: 'T1', slackUserId: 'U1', login: 'ayse', verified: true });
const tool = async (name: string) => (await codeTools(ctx)).find((t) => t.name === name)!;
const change = () => ({
  repo: 'ekip/app', branch: 'vira/duzelt', message: 'düzelt',
  changes: [{ path: 'Sources/A.swift', content: 'bir\nİKİ\nüç\n' }],
});

test('GitHub hesabı ancak Slack’ten onay koduyla bağlanır', async () => {
  const token = new URL(await githubLinkUrl('T1', 'U1')).searchParams.get('k')!;
  expect(await githubLinkOwner(token)).toEqual({ teamId: 'T1', userId: 'U1' });
  const code = await pendingGithubUser({ teamId: 'T1', userId: 'U1' }, 'ayse');
  const tools = await tool('github_change_files');
  expect(await tools.allowed!(ctx)).toBe(false);
  expect(await confirmGithubUser('T1', 'U2', code)).toBeNull();
  expect(await confirmGithubUser('T1', 'U1', '000000')).toBeNull();
  expect(await confirmGithubUser('T1', 'U1', code)).toBe('ayse');
  expect(await tools.allowed!(ctx)).toBe(true);
});

test('onay kodu beş yanlış denemeden sonra geçersizdir', async () => {
  const code = await pendingGithubUser({ teamId: 'T1', userId: 'U1' }, 'ayse');
  for (let i = 0; i < 5; i++) await confirmGithubUser('T1', 'U1', 'yanlis');
  expect(await confirmGithubUser('T1', 'U1', code)).toBeNull();
});

test('kartta değişen satırlar görünür; onaylanan içerik vira/ dalına yazılır', async () => {
  await link();
  const t = await tool('github_change_files');
  expect(t.kind).toBe('write');
  const input = t.schema.parse(change());
  const preview = await t.preview!(input, ctx);
  expect(preview).toContain('vira/duzelt');
  expect(preview).toContain('-iki');
  expect(preview).toContain('+İKİ');
  expect(calls.filter((c) => c.method === 'POST' && c.path.includes('/git/'))).toHaveLength(0);

  const result = await t.run(t.schema.parse(input), ctx);
  expect(result).toContain('vira/duzelt');
  expect(calls.find((c) => c.path.endsWith('/git/trees'))!.body).toMatchObject({ base_tree: 'tree1', tree: [{ path: 'Sources/A.swift', content: 'bir\nİKİ\nüç\n' }] });
  expect(calls.find((c) => c.path.endsWith('/git/commits') && c.method === 'POST')!.body.parents).toEqual(['base1']);
  expect(calls.find((c) => c.path.endsWith('/git/refs'))!.body).toEqual({ ref: 'refs/heads/vira/duzelt', sha: 'commit2' });
});

test.each([
  ['main', 'Sources/A.swift'],
  ['vira/x', '.github/workflows/ci.yml'],
  ['vira/x', 'Dockerfile'],
  ['vira/x', 'ios/fastlane/Fastfile'],
  ['vira/x', 'App.xcodeproj/project.pbxproj'],
  ['vira/x', 'package.json'],
  ['vira/x', 'Package.swift'],
  ['vira/x', 'Package@swift-6.0.swift'],
  ['vira/x', 'App/Tests.xctestplan'],
  ['vira/x', '../kacak'],
  ['vira/../main', 'Sources/A.swift'],
])('dal %s, yol %s yazılamaz', async (branch, path) => {
  await link();
  const t = await tool('github_change_files');
  await expect(async () => t.preview!(t.schema.parse({ ...change(), branch, changes: [{ path, content: 'x' }] }), ctx)).rejects.toThrow();
});

test('depoda yazma yetkisi olmayan kişi değiştiremez', async () => {
  await link();
  answers['GET /repos/ekip/app/collaborators/ayse/permission'] = { permission: 'read' };
  const t = await tool('github_change_files');
  await expect(t.preview!(t.schema.parse(change()), ctx)).rejects.toThrow('yazma yetkin yok');
});

test('birleştirme onaylanan commit’e sabitlenir', async () => {
  await link();
  answers['GET /repos/ekip/app/pulls/3'] = { number: 3, title: 'Düzelt', state: 'open', head: { sha: 'h1', ref: 'vira/duzelt', repo: { full_name: 'ekip/app' } }, base: { ref: 'main' } };
  answers['GET /repos/ekip/app/pulls/3/files'] = [{ filename: 'Sources/A.swift', status: 'modified', additions: 1, deletions: 1 }];
  answers['PUT /repos/ekip/app/pulls/3/merge'] = { merged: true };
  const t = await tool('github_merge_pr');
  const input = t.schema.parse({ repo: 'ekip/app', number: 3 });
  expect(await t.preview!(input, ctx)).toContain('Sources/A.swift');
  await t.run(t.schema.parse(input), ctx);
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ sha: 'h1' });
});

test('PR açılınca derleme sonucu izlenir ve konuya yazılır', async () => {
  await link();
  answers['POST /repos/ekip/app/pulls'] = { number: 7, html_url: 'https://github.com/ekip/app/pull/7', head: { sha: 'h7' } };
  const t = await tool('github_open_pr');
  await t.run(t.schema.parse({ repo: 'ekip/app', branch: 'vira/duzelt', title: 'Düzelt', body: '' }), ctx);
  const s = fakeSlack();
  const job = (await claim())!;
  expect(job.kind).toBe('watch');

  answers['GET /repos/ekip/app/commits/h7/check-runs'] = { total_count: 1, check_runs: [{ name: 'build', status: 'in_progress', conclusion: null }] };
  await watchChecks(job, { slack: s.slack });
  expect(s.api.post).not.toHaveBeenCalled();
  expect((await db.select().from(jobs))[0].status).toBe('running');

  answers['GET /repos/ekip/app/commits/h7/check-runs'] = { total_count: 1, check_runs: [{ name: 'build', status: 'completed', conclusion: 'failure' }] };
  await watchChecks(job, { slack: s.slack });
  expect(s.api.post.mock.calls[0].slice(0, 2)).toEqual(['C1', '100.0']);
  expect(s.texts()[0]).toContain('build');
  expect((await db.select().from(jobs))[0].status).toBe('done');
});

test('100’den fazla dosyalı PR’da listenin eksik olduğu kartta yazar', async () => {
  await link();
  answers['GET /repos/ekip/app/pulls/4'] = { number: 4, title: 'Büyük', state: 'open', changed_files: 250, head: { sha: 'h4', ref: 'x' }, base: { ref: 'main' } };
  answers['GET /repos/ekip/app/pulls/4/files'] = [{ filename: 'a', status: 'modified', additions: 1, deletions: 0 }];
  const t = await tool('github_merge_pr');
  expect(await t.preview!(t.schema.parse({ repo: 'ekip/app', number: 4 }), ctx)).toContain('249 dosya daha');
});
