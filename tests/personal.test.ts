import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { jobs, personalAccounts } from '../src/db/schema';
import { confirmPersonal, personalLinkUrl, savePersonal } from '../src/lib/connect/personal';
import { claim } from '../src/lib/queue';
import { readingProvider } from '../src/lib/tools/reading';
import { scheduleProvider } from '../src/lib/tools/schedule';
import { handleJob } from '../src/worker/handle';
import { fakeSlack } from './fake-slack';
import { resetDb, seedTeam } from './db';

process.env.PUBLIC_URL = 'https://vira.test';
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'D1' };
const calls: { url: string; auth: string; body?: any }[] = [];

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), auth: new Headers(init?.headers).get('authorization') ?? '', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const answers: Record<string, unknown> = {
      'https://api.feedbin.com/v2/authentication.json': {},
      'https://api.feedbin.com/v2/unread_entries.json': [2, 1],
      'https://api.feedbin.com/v2/entries.json': [{ title: 'Swift haberi', url: 'https://ornek/1' }],
      'https://api.raindrop.io/rest/v1/user': { user: {} },
      'https://api.raindrop.io/rest/v1/raindrops/0': { items: [{ title: 'Kayıt', link: 'https://ornek/2' }] },
      'https://api.raindrop.io/rest/v1/raindrop': { item: {} },
    };
    const key = url.origin + url.pathname;
    return key in answers ? new Response(JSON.stringify(answers[key])) : new Response('{}', { status: 401 });
  }));
});

const tool = async (provider: typeof readingProvider, name: string) => (await provider(ctx)).find((t) => t.name === name)!;
const token = async () => new URL(await personalLinkUrl('T1', 'U1')).searchParams.get('k')!;

test('kişisel hesap ancak Slack’ten kodla açılır, yalnız özelde ve yalnız sahibine', async () => {
  const code = await savePersonal(await token(), { feedbinEmail: 'a@b.c', feedbinPassword: 'feed-gizli', raindropToken: 'rain-gizli' });
  expect(code).toMatch(/^\d{6}$/);
  const [row] = await db.select().from(personalAccounts);
  expect(JSON.stringify(row)).not.toContain('gizli');
  expect(await readingProvider(ctx)).toEqual([]);
  expect(await confirmPersonal('T1', 'U2', code!)).toBe(false);
  expect(await confirmPersonal('T1', 'U1', code!)).toBe(true);

  const unread = await tool(readingProvider, 'reading_unread');
  expect(await unread.allowed!(ctx)).toBe(true);
  expect(await unread.allowed!({ ...ctx, userId: 'U2' })).toBe(false);
  expect(await unread.allowed!({ ...ctx, threadKey: 'C1:1.0' })).toBe(false);
  expect(await unread.run({}, ctx)).toContain('Swift haberi');
  expect(await (await tool(readingProvider, 'reading_search')).run({ query: 'x' }, ctx)).toContain('Kayıt');
  expect((await tool(readingProvider, 'reading_save')).kind).toBe('write');
});

test('yanlış bilgi saklanmaz', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
  expect(await savePersonal(await token(), { feedbinEmail: 'a@b.c', feedbinPassword: 'x', raindropToken: '' })).toBeNull();
  expect(await db.select().from(personalAccounts)).toHaveLength(0);
});

const schedule = async (input: object, c = ctx) => {
  const t = (await scheduleProvider(c)).find((x) => x.name === 'schedule_add')!;
  expect(t.kind).toBe('write');
  return t.run(t.schema.parse(input), c);
};
const due = () => db.update(jobs).set({ leaseUntil: new Date(Date.now() - 1000) });

test('hatırlatma zamanı gelince bir kez yazar', async () => {
  await schedule({ text: 'sürümü yolla', inMinutes: 30 });
  expect(await claim()).toBeNull();
  await due();
  const s = fakeSlack();
  await handleJob((await claim())!, { slack: s.slack, call: vi.fn() as never, providers: [] });
  expect(s.api.post.mock.calls[0].slice(0, 2)).toEqual(['D1', undefined]);
  expect(s.texts()[0]).toBe('⏰ sürümü yolla');
  expect((await db.select().from(jobs)).map((j) => j.status)).toEqual(['done']);
});

test('günlük görev isteği çalıştırır ve ertesi güne yeniden kurulur', async () => {
  await schedule({ text: 'açık işleri özetle', inMinutes: 1, daily: true, run: true });
  await due();
  const s = fakeSlack();
  const call = vi.fn(async (_t: string, _r: any) => ({
    stop_reason: 'end_turn', content: [{ type: 'text', text: 'özet' }], usage: { input_tokens: 1, output_tokens: 1 },
  }) as any);
  await handleJob((await claim())!, { slack: s.slack, call, providers: [] });
  await handleJob((await claim())!, { slack: s.slack, call, providers: [] });
  expect(s.texts()).toEqual(['özet']);
  expect(JSON.stringify(call.mock.calls[0][1].messages)).toContain('açık işleri özetle');
  const rows = await db.select().from(jobs);
  expect(rows.filter((j) => j.kind === 'reminder' && j.status === 'running')).toHaveLength(1);
});

test('kişi yalnız kendi görevlerini görür ve iptal eder; en çok 20', async () => {
  await schedule({ text: 'benim', inMinutes: 5 });
  const other = (await scheduleProvider({ ...ctx, userId: 'U2' }));
  expect(await other.find((t) => t.name === 'schedule_list')!.run({}, { ...ctx, userId: 'U2' })).toBe('Planlanmış görev yok.');
  const [row] = await db.select().from(jobs);
  const cancel = (await scheduleProvider(ctx)).find((t) => t.name === 'schedule_cancel')!;
  expect(cancel.kind).toBe('write');
  await expect(cancel.run({ id: row.id }, { ...ctx, userId: 'U2' })).rejects.toThrow();
  await cancel.run({ id: row.id }, ctx);
  expect((await db.select().from(jobs))[0].status).toBe('done');
  for (let i = 0; i < 20; i++) await schedule({ text: 'x', inMinutes: 5 });
  await expect(schedule({ text: 'x', inMinutes: 5 })).rejects.toThrow();
  await expect(schedule({ text: 'x', at: '2020-01-01T10:00:00+03:00' })).rejects.toThrow();
});
