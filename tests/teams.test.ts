import { eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { members, teams } from '../src/db/schema';
import { open } from '../src/lib/crypto';
import {
  adminForToken, consumeLink, createLoginLink, installTeam, isAdmin, saveSettings, setMember, settingsView,
  type Settings,
} from '../src/lib/teams';
import { resetDb, seedTeam } from './db';

process.env.PUBLIC_URL = 'https://vira.test';
process.env.DEFAULT_MODEL = 'test-model';
process.env.DEFAULT_INPUT_USD_PER_MTOK = '4';
process.env.DEFAULT_OUTPUT_USD_PER_MTOK = '20';
process.env.DEFAULT_CACHE_READ_USD_PER_MTOK = '0.2';
beforeEach(resetDb);

const boss = { teamId: 'T1', userId: 'U1' };
const install = (installer = 'U1', botToken = 'xoxb-1') => installTeam({ teamId: 'T1', name: 'Ekip', botToken, installer });
const settings: Settings = { model: 'test-model', inputUsdPerMTok: 4, outputUsdPerMTok: 20, cacheReadUsdPerMTok: 0.2, monthlyLimitUsd: 25 };
const okCheck = vi.fn(async () => {});
const tokenOf = async (userId = 'U1') => new URL(await createLoginLink('T1', userId)).searchParams.get('k')!;

test('ilk kuran yönetici olur, yeniden kurulum yöneticiyi ve ayarları değiştirmez', async () => {
  await install();
  await saveSettings(boss, settings, okCheck);
  await install('U2', 'xoxb-2');
  expect(await isAdmin('T1', 'U1')).toBe(true);
  expect(await isAdmin('T1', 'U2')).toBe(false);
  const [t] = await db.select().from(teams);
  expect(open(t.botToken, 'team:T1:bot')).toBe('xoxb-2');
  expect(t.monthlyLimitUsd).toBe(25);
});

test('giriş bağlantısı bir kez kullanılır, oturum yönetici kaldıkça geçerlidir', async () => {
  await install();
  const token = await tokenOf();
  expect(await adminForToken(token)).toBeNull();
  const session = (await consumeLink(token))!;
  expect(await consumeLink(token)).toBeNull();
  expect(await adminForToken(session)).toEqual(boss);
  await db.update(members).set({ isAdmin: false }).where(eq(members.slackUserId, 'U1'));
  expect(await adminForToken(session)).toBeNull();
});

test('yönetici olmayan kaydedemez', async () => {
  await install();
  const other = { teamId: 'T1', userId: 'U9' };
  await expect(saveSettings(other, settings, okCheck)).rejects.toThrow();
  await expect(setMember(other, 'U9', { isAdmin: true, canReplyReviews: true })).rejects.toThrow();
});

test('son yönetici çıkarılamaz, ikinci yönetici varken çıkarılabilir', async () => {
  await install();
  await expect(setMember(boss, 'U1', { isAdmin: false, canReplyReviews: false })).rejects.toThrow();
  await setMember(boss, 'U2', { isAdmin: true, canReplyReviews: false });
  await setMember(boss, 'U1', { isAdmin: false, canReplyReviews: false });
  expect(await isAdmin('T1', 'U1')).toBe(false);
});

test('anahtar denenir; geçersizse kaydedilmez, geri de gösterilmez', async () => {
  await install();
  await expect(
    saveSettings(boss, { ...settings, apiKey: 'sk-bad' }, async () => { throw new Error('401'); }),
  ).rejects.toMatchObject({ code: 'anahtar' });
  expect((await settingsView(boss)).hasKey).toBe(false);
  await saveSettings(boss, { ...settings, apiKey: 'sk-good' }, okCheck);
  expect(okCheck).toHaveBeenLastCalledWith('anthropic', 'sk-good', 'test-model');
  const view = await settingsView(boss);
  expect(view.hasKey).toBe(true);
  expect(JSON.stringify(view)).not.toMatch(/sk-good|xoxb/);
});

test('negatif ya da boş sayı kaydedilmez', async () => {
  await install();
  for (const bad of [-1, Number.NaN])
    await expect(saveSettings(boss, { ...settings, monthlyLimitUsd: bad }, okCheck)).rejects.toMatchObject({ code: 'sayi' });
});

test('başka ekibin üyeleri görünmez', async () => {
  await install();
  await seedTeam({ id: 'T2' });
  await db.insert(members).values({ teamId: 'T2', slackUserId: 'U7', isAdmin: true });
  expect((await settingsView(boss)).members.map((m) => m.slackUserId)).toEqual(['U1']);
});
