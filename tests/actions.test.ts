import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { db } from '../src/db/client';
import { actions, jobs, threads } from '../src/db/schema';
import { decide, execute, propose } from '../src/lib/actions';
import { ToolError, type Tool } from '../src/lib/agent/tool';
import { resetDb, seedTeam } from './db';
import { fakeSlack } from './fake-slack';

const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1:1.0' };
let allowed = true;
const run = vi.fn(async (_input: unknown) => 'açıldı');
const tool: Tool = {
  name: 'create', description: 'd', kind: 'write', schema: z.object({ title: z.string() }),
  preview: async (i) => `Başlık: ${i.title}`, allowed: async () => allowed, run,
};
let s: ReturnType<typeof fakeSlack>;
const deps = () => ({ slack: s.slack, providers: [async () => [tool]] });

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  allowed = true;
  run.mockClear();
  s = fakeSlack();
});

async function proposed() {
  await propose(ctx, tool, { title: 'x' }, s.api);
  return (await db.select().from(actions))[0].id;
}
const status = async () => (await db.select().from(actions))[0].status;

test('kart işi aynen gösterir', async () => {
  await proposed();
  const [channel, thread, , blocks] = s.api.post.mock.calls[0];
  expect([channel, thread]).toEqual(['C1', '1.0']);
  expect(JSON.stringify(blocks)).toContain('Başlık: x');
});

test('yalnız isteyen ve yalnız kendi ekibinden onaylar', async () => {
  const id = await proposed();
  expect(await decide(id, 'T1', 'U2', true)).toBe('denied');
  expect(await decide(id, 'T2', 'U1', true)).toBe('gone');
  expect(await status()).toBe('pending');
});

test('iki kez basılınca bir kez çalışır', async () => {
  const id = await proposed();
  expect(await decide(id, 'T1', 'U1', true)).toBe('queued');
  expect(await decide(id, 'T1', 'U1', true)).toBe('gone');
  expect(await db.select().from(jobs)).toHaveLength(1);
  await execute(id, 'T1', deps());
  await execute(id, 'T1', deps());
  expect(run).toHaveBeenCalledExactlyOnceWith({ title: 'x' }, ctx);
  expect(await status()).toBe('done');
  expect(JSON.stringify((await db.select().from(threads))[0].notes)).toContain('açıldı');
});

test('vazgeçilen iş çalışmaz', async () => {
  const id = await proposed();
  expect(await decide(id, 'T1', 'U1', false)).toBe('cancelled');
  await execute(id, 'T1', deps());
  expect(run).not.toHaveBeenCalled();
});

test('süresi geçmiş onay çalışmaz', async () => {
  const id = await proposed();
  await db.update(actions).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(actions.id, id));
  expect(await decide(id, 'T1', 'U1', true)).toBe('gone');
});

test('yarıda kalan iş tekrarlanmaz', async () => {
  const id = await proposed();
  await db.update(actions).set({ status: 'running' }).where(eq(actions.id, id));
  await execute(id, 'T1', deps());
  expect(run).not.toHaveBeenCalled();
  expect(await status()).toBe('unknown');
  expect(s.texts().at(-1)).toContain('bilinmiyor');
});

test('yetki çalıştırma anında da denetlenir', async () => {
  const id = await proposed();
  await decide(id, 'T1', 'U1', true);
  allowed = false;
  await execute(id, 'T1', deps());
  expect(run).not.toHaveBeenCalled();
  expect(await status()).toBe('failed');
});

test('ToolError "yapılamadı", beklenmeyen hata "bilinmiyor" olur', async () => {
  let id = await proposed();
  await decide(id, 'T1', 'U1', true);
  run.mockRejectedValueOnce(new ToolError('GitHub reddetti'));
  await execute(id, 'T1', deps());
  expect(await status()).toBe('failed');
  expect(s.texts().at(-1)).toContain('GitHub reddetti');
  await db.delete(actions);
  id = await proposed();
  await decide(id, 'T1', 'U1', true);
  run.mockRejectedValueOnce(new Error('ECONNRESET gizli'));
  await execute(id, 'T1', deps());
  expect(await status()).toBe('unknown');
  expect(s.texts().at(-1)).not.toContain('gizli');
});

test('çok uzun iş onaya gönderilmez', async () => {
  await expect(propose(ctx, tool, { title: 'x'.repeat(20_000) }, s.api)).rejects.toThrow(ToolError);
});
