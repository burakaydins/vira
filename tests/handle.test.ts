import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { jobs, members } from '../src/db/schema';
import { BadKeyError, BudgetError, NoKeyError } from '../src/lib/ai/model';
import { claim, enqueue } from '../src/lib/queue';
import { handleJob } from '../src/worker/handle';
import { resetDb, seedTeam } from './db';
import { fakeSlack } from './fake-slack';

process.env.PUBLIC_URL = 'https://vira.test';
beforeEach(async () => {
  await resetDb();
  await seedTeam();
});

async function run(payload: object, call: () => Promise<unknown>, attempts?: number) {
  await enqueue({ teamId: 'T1', threadKey: 'C1:1.0', dedupeKey: 'e', kind: 'message', payload: { channel: 'C1', threadTs: '1.0', ts: '1.0', user: 'U1', text: 'selam', ...payload } });
  const job = (await claim())!;
  if (attempts) job.attempts = attempts;
  const s = fakeSlack();
  const spy = vi.fn(call);
  await handleJob(job, { slack: s.slack, call: spy as never, providers: [] });
  return { s, call: spy, status: (await db.select().from(jobs))[0].status };
}
const ok = async () => ({ content: [{ type: 'text', text: 'merhaba' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
const fail = (e: Error) => async () => {
  throw e;
};

test('başarılı tur konuya tek mesaj yazar', async () => {
  const r = await run({}, ok);
  expect(r.s.api.post).toHaveBeenCalledExactlyOnceWith('C1', '1.0', 'merhaba');
  expect(r.s.api.react).toHaveBeenCalled();
  expect(r.s.api.unreact).toHaveBeenCalled();
  expect(r.status).toBe('done');
});

test.each([
  [new NoKeyError(), 'Yapay zekâ anahtarı bağlı değil'],
  [new BadKeyError(), 'Anahtar geçersiz'],
  [new BudgetError(), 'Bu ayın harcama sınırı doldu'],
  [new Error('gizli-ayrıntı'), 'Yanıtlayamadım'],
])('%o için anlaşılır mesaj', async (error, expected) => {
  const r = await run({}, fail(error));
  expect(r.s.texts()).toHaveLength(1);
  expect(r.s.texts()[0]).toContain(expected);
  expect(r.s.texts()[0]).not.toContain('gizli');
  expect(r.status).toBe('failed');
});

test('üçten fazla denenen iş modeli çağırmadan hata der', async () => {
  const r = await run({}, ok, 4);
  expect(r.call).not.toHaveBeenCalled();
  expect(r.s.texts()[0]).toContain('Yanıtlayamadım');
});

test('özelden "Ayarlar" yazan yöneticiye bağlantı gider, model çağrılmaz', async () => {
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  const r = await run({ channel: 'D1', threadTs: undefined, text: 'Ayarlar' }, ok);
  expect(r.call).not.toHaveBeenCalled();
  expect(r.s.texts()[0]).toContain('https://vira.test/giris?k=');
});

test('yönetici olmayana ve kanalda bağlantı verilmez', async () => {
  const r = await run({ channel: 'D1', threadTs: undefined, text: 'ayarlar' }, ok);
  expect(r.s.texts()[0]).not.toContain('/giris');
});
