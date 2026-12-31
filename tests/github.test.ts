import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { connections, members } from '../src/db/schema';
import { ToolError } from '../src/lib/agent/tool';
import { connectGithub } from '../src/lib/connect/github';
import { installTeam } from '../src/lib/teams';
import { githubProvider } from '../src/lib/tools/github';
import { resetDb, seedTeam } from './db';

Object.assign(process.env, {
  GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'vira', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's',
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) as string,
});
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C:1' };
const calls: { method: string; url: string; body?: string }[] = [];
let answers: Record<string, unknown> = {};

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  calls.length = 0;
  answers = {
    '/access_tokens': { token: 't' },
    '/installation/repositories': { repositories: [{ full_name: 'ekip/app', private: true }] },
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body as string });
    const hit = Object.entries(answers).find(([k]) => String(input).includes(k));
    if (!hit) return new Response('{}', { status: 404 });
    return hit[1] instanceof Response ? hit[1].clone() : Response.json(hit[1]);
  }));
});

async function tools() {
  await db.insert(connections).values({ teamId: 'T1', kind: 'github', secret: '-', config: { installationId: 5, account: 'ekip' } });
  const list = await githubProvider(ctx);
  return (name: string) => list.find((t) => t.name === name)!;
}

test('bağlantı yoksa araç yok', async () => {
  expect(await githubProvider(ctx)).toEqual([]);
});

test('seçili olmayan depo reddedilir, kalıba uymayan ada istek atılmaz', async () => {
  const t = await tools();
  await expect(t('github_read_file').run({ repo: 'baska/depo', path: 'a' }, ctx)).rejects.toThrow(ToolError);
  expect(calls.some((c) => c.url.includes('/contents/'))).toBe(false);
  calls.length = 0;
  for (const repo of ['ekip/app/../x', '../..', 'ekip'])
    await expect(t('github_read_file').run({ repo, path: 'a' }, ctx)).rejects.toThrow(ToolError);
  await expect(t('github_read_file').run({ repo: 'ekip/app', path: '../../x' }, ctx)).rejects.toThrow(ToolError);
  expect(calls).toHaveLength(0);
});

test('büyük dosya kesilir ve söylenir', async () => {
  const t = await tools();
  answers['/contents/'] = { type: 'file', content: Buffer.from('a'.repeat(200_000)).toString('base64') };
  const out = await t('github_read_file').run({ repo: 'ekip/app', path: 'A.swift' }, ctx);
  expect(out.length).toBeLessThan(101_000);
  expect(out).toContain('kesildi');
});

test('arama sonucu yalnız istenen depodan', async () => {
  const t = await tools();
  answers['/search/code'] = { items: [
    { path: 'A.swift', repository: { full_name: 'ekip/app' } },
    { path: 'B.swift', repository: { full_name: 'yabanci/depo' } },
  ] };
  const out = await t('github_search_code').run({ repo: 'ekip/app', query: 'x repo:yabanci/depo' }, ctx);
  expect(out).toContain('A.swift');
  expect(out).not.toContain('B.swift');
  expect(decodeURIComponent(calls.at(-1)!.url)).not.toContain('repo:yabanci');
});

test('önizleme depo, başlık ve gövdeyi gösterir; çalıştırma tek POST atar', async () => {
  const t = await tools();
  const input = { repo: 'ekip/app', title: 'Çökme', body: 'Ödeme ekranı' };
  const preview = await t('github_create_issue').preview!(input, ctx);
  for (const s of ['ekip/app', 'Çökme', 'Ödeme ekranı']) expect(preview).toContain(s);
  answers['/repos/ekip/app/issues'] = { html_url: 'https://github.com/ekip/app/issues/1' };
  expect(await t('github_create_issue').run(input, ctx)).toContain('issues/1');
  expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues'))).toHaveLength(1);
});

test('GitHub reddederse ToolError, sunucu hatasında sıradan hata', async () => {
  const t = await tools();
  const input = { repo: 'ekip/app', title: 't', body: '' };
  answers['/repos/ekip/app/issues'] = new Response('{}', { status: 422 });
  await expect(t('github_create_issue').run(input, ctx)).rejects.toThrow(ToolError);
  answers['/repos/ekip/app/issues'] = new Response('{}', { status: 502 });
  await expect(t('github_create_issue').run(input, ctx)).rejects.not.toThrow(ToolError);
});

test('kurulum yalnız kullanıcının erişebildiği ve başkasına bağlı olmayan kimlikle kaydedilir', async () => {
  const boss = { teamId: 'T1', userId: 'U1' };
  process.env.DEFAULT_MODEL = 'm';
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U1' });
  answers['/login/oauth/access_token'] = { access_token: 'ghu' };
  answers['/user/installations'] = { installations: [{ id: 5, account: { login: 'ekip', type: 'Organization' } }] };
  answers['/user/memberships/orgs/ekip'] = { state: 'active', role: 'admin' };
  expect(await connectGithub(boss, 'code', 9)).toBe(false);
  expect(await db.select().from(connections)).toHaveLength(0);
  expect(await connectGithub(boss, 'code', 5)).toBe(true);
  await seedTeam({ id: 'T2' });
  await db.insert(members).values({ teamId: 'T2', slackUserId: 'U2', isAdmin: true });
  expect(await connectGithub({ teamId: 'T2', userId: 'U2' }, 'code', 5)).toBe(false);
  await expect(connectGithub({ teamId: 'T1', userId: 'U9' }, 'code', 5)).rejects.toThrow();
});
