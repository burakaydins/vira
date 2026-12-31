import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { connections, members } from '../src/db/schema';
import { ToolError } from '../src/lib/agent/tool';
import { ascToken, saveAppStore } from '../src/lib/connect/appstore';
import { seal } from '../src/lib/crypto';
import { installTeam, settingsView } from '../src/lib/teams';
import { appStoreProvider } from '../src/lib/tools/appstore';
import { toolsFor } from '../src/lib/tools';
import { resetDb, seedTeam } from './db';

const p8 = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C:1' };
let answers: Record<string, unknown>;
const calls: { method: string; url: string; body?: string }[] = [];

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  calls.length = 0;
  answers = {};
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body as string });
    const hit = Object.entries(answers).find(([k]) => String(input).includes(k));
    if (!hit) return new Response('{}', { status: 404 });
    return hit[1] instanceof Response ? hit[1].clone() : Response.json(hit[1]);
  }));
});

async function connect(canReply = false) {
  await db.insert(connections).values({ teamId: 'T1', kind: 'appstore', secret: seal(p8, 'team:T1:appstore'), config: { issuerId: 'iss', keyId: 'KID' } });
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', canReplyReviews: canReply });
  const list = await toolsFor(ctx, [appStoreProvider]);
  return { list, t: (n: string) => list.find((x) => x.name === n)! };
}
const review = { data: { id: 'r1', attributes: { rating: 2, title: 'Kötü', body: 'Açılmıyor', reviewerNickname: 'a', territory: 'TUR' } } };

test('token ES256 ve Apple alanlarını taşır', async () => {
  const jwt = await ascToken('KID', 'iss', p8);
  expect(decodeProtectedHeader(jwt)).toMatchObject({ alg: 'ES256', kid: 'KID', typ: 'JWT' });
  const c = decodeJwt(jwt);
  expect(c).toMatchObject({ iss: 'iss', aud: 'appstoreconnect-v1' });
  expect(c.exp! - c.iat!).toBeLessThanOrEqual(900);
});

test('yetkisiz üye yorum cevaplama aracını görmez, yetkili görür', async () => {
  const { list } = await connect(false);
  expect(list.map((x) => x.name)).toContain('asc_list_reviews');
  expect(list.map((x) => x.name)).not.toContain('asc_reply_review');
  await db.update(members).set({ canReplyReviews: true });
  expect((await toolsFor(ctx, [appStoreProvider])).map((x) => x.name)).toContain('asc_reply_review');
});

test('önizleme puanı, yorumu ve cevabı gösterir; çalıştırma tek POST atar', async () => {
  const { t } = await connect(true);
  answers['/v1/customerReviews/r1'] = review;
  answers['/v1/customerReviewResponses'] = { data: {} };
  const input = { reviewId: 'r1', response: 'Düzelttik' };
  const preview = await t('asc_reply_review').preview!(input, ctx);
  for (const s of ['2/5', 'Açılmıyor', 'Düzelttik']) expect(preview).toContain(s);
  await t('asc_reply_review').run(input, ctx);
  const posts = calls.filter((c) => c.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].body!).data).toEqual({
    type: 'customerReviewResponses', attributes: { responseBody: 'Düzelttik' },
    relationships: { review: { data: { type: 'customerReviews', id: 'r1' } } },
  });
});

test('geri bildirimde test uzmanı e-postası yoktur', async () => {
  const { t } = await connect();
  answers['betaFeedbackCrashSubmissions'] = { data: [{ id: 'f1', attributes: { comment: 'çöktü', email: 'kisi@example.com', deviceModel: 'iPhone' } }] };
  answers['betaFeedbackScreenshotSubmissions'] = { data: [] };
  const out = await t('asc_list_feedback').run({ appId: '1' }, ctx);
  expect(out).toContain('çöktü');
  expect(out).not.toContain('kisi@');
});

test('uzun çökme kaydı baştan korunarak kesilir', async () => {
  const { t } = await connect();
  answers['/crashLog'] = { data: { attributes: { logText: 'BAS' + 'x'.repeat(100_000) } } };
  const out = await t('asc_get_crash_log').run({ feedbackId: 'f1' }, ctx);
  expect(out.startsWith('BAS')).toBe(true);
  expect(out.length).toBeLessThan(61_000);
});

test('401 anlaşılır hata olur, kimlikte yol karakteri kabul edilmez', async () => {
  const { t } = await connect();
  answers['/v1/apps'] = new Response('{}', { status: 401 });
  await expect(t('asc_list_apps').run({}, ctx)).rejects.toThrow('App Store Connect anahtarı geçersiz');
  calls.length = 0;
  await expect(t('asc_list_reviews').run({ appId: '1/../users' }, ctx)).rejects.toThrow(ToolError);
  expect(calls).toHaveLength(0);
});

test('anahtar denenerek kaydedilir ve sayfaya geri dönmez', async () => {
  process.env.DEFAULT_MODEL = 'm';
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U1' });
  const boss = { teamId: 'T1', userId: 'U1' };
  answers['/v1/apps'] = new Response('{}', { status: 401 });
  await expect(saveAppStore(boss, { issuerId: 'i', keyId: 'k', p8 })).rejects.toMatchObject({ code: 'appstore' });
  answers['/v1/apps'] = { data: [] };
  await saveAppStore(boss, { issuerId: 'i', keyId: 'k', p8 });
  const view = await settingsView(boss);
  expect(view.connections).toEqual([{ kind: 'appstore', config: { issuerId: 'i', keyId: 'k' } }]);
  expect(JSON.stringify(view)).not.toContain('PRIVATE KEY');
  await expect(saveAppStore({ teamId: 'T1', userId: 'U9' }, { issuerId: 'i', keyId: 'k', p8 })).rejects.toThrow();
});
