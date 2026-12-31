import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client';
import { members, teams, usage } from '../src/db/schema';
import { BadKeyError, callModel } from '../src/lib/ai/model';
import { RequestRejected } from '../src/lib/ai/errors';
import { seal } from '../src/lib/crypto';
import { safeRequest } from '../src/lib/net/safe-request';
import { exportData, saveSettings, settingsView, type Settings } from '../src/lib/teams';
import { webProvider } from '../src/lib/tools/web';
import { resetDb, seedTeam } from './db';

vi.mock('../src/lib/net/safe-request', async (original) => ({
  ...(await original<typeof import('../src/lib/net/safe-request')>()),
  safeRequest: vi.fn(),
}));

const LOCAL = 'http://localhost:11434/v1';
const boss = { teamId: 'T1', userId: 'U1' };
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1' };
const useOpenai = (apiBaseUrl: string) =>
  db.update(teams).set({ provider: 'openai', openaiKey: seal('o-anahtar', 'team:T1:openai'), apiBaseUrl, model: 'm1' }).where(eq(teams.id, 'T1'));
const reply = (message: object, finish_reason = 'stop') => ({
  choices: [{ message, finish_reason }],
  usage: { prompt_tokens: 1000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 400 } },
});

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  vi.mocked(safeRequest).mockReset();
  process.env.OPENAI_COMPATIBLE_BASE_URL = LOCAL;
});
afterEach(() => vi.unstubAllGlobals());

test('geçmiş ve araçlar OpenAI biçimine çevrilir, cevap iç biçime döner', async () => {
  await useOpenai(LOCAL);
  const f = vi.fn(async (_u: string, _i: any) =>
    Response.json(reply({ content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'ara', arguments: '{"q":"x"}' } }] }, 'tool_calls')));
  vi.stubGlobal('fetch', f);
  const res = await callModel('T1', {
    system: 'sistem',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'merhaba' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'bakıyorum' }, { type: 'tool_use', id: 'c1', name: 'ara', input: { q: 'a' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'sonuç' }] },
    ],
    tools: [{ name: 'ara', description: 'arar', input_schema: { type: 'object' } }],
  });

  const [url, init] = f.mock.calls[0];
  expect(url).toBe(`${LOCAL}/chat/completions`);
  expect(init.headers.authorization).toBe('Bearer o-anahtar');
  expect(init.redirect).toBe('error');
  const sent = JSON.parse(init.body);
  expect(sent.model).toBe('m1');
  expect(sent.messages).toEqual([
    { role: 'system', content: 'sistem' },
    { role: 'user', content: 'merhaba' },
    { role: 'assistant', content: 'bakıyorum', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ara', arguments: '{"q":"a"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'sonuç' },
  ]);
  expect(sent.tools).toEqual([{ type: 'function', function: { name: 'ara', description: 'arar', parameters: { type: 'object' } } }]);
  expect(res.stop_reason).toBe('tool_use');
  expect(res.content).toEqual([{ type: 'tool_use', id: 'c2', name: 'ara', input: { q: 'x' } }]);
  expect(res.usage).toMatchObject({ input_tokens: 600, cache_read_input_tokens: 400, output_tokens: 1000 });
  expect(await db.select().from(usage)).toHaveLength(1);
});

test('genel adres korumalı istemciyle çağrılır; hata kodları ayrılır', async () => {
  await useOpenai('https://api.ornek.example/v1');
  const req = { system: 's', messages: [{ role: 'user' as const, content: 'x' }], tools: [] };
  vi.mocked(safeRequest).mockResolvedValueOnce({ status: 200, headers: {}, text: JSON.stringify(reply({ content: 'tamam' })) });
  expect((await callModel('T1', req)).content).toEqual([{ type: 'text', text: 'tamam' }]);
  expect(vi.mocked(safeRequest).mock.calls[0][0]).toBe('https://api.ornek.example/v1/chat/completions');
  vi.mocked(safeRequest).mockResolvedValueOnce({ status: 401, headers: {}, text: '{}' });
  await expect(callModel('T1', req)).rejects.toThrow(BadKeyError);
  vi.mocked(safeRequest).mockResolvedValueOnce({ status: 400, headers: {}, text: '{}' });
  await expect(callModel('T1', req)).rejects.toThrow(RequestRejected);
});

const settings: Settings = {
  provider: 'openai', apiKey: 'o-yeni', baseUrl: 'https://api.ornek.example/v1/', model: 'm2',
  inputUsdPerMTok: 1, outputUsdPerMTok: 2, cacheReadUsdPerMTok: 0, monthlyLimitUsd: 5,
};

test('adres ve anahtar kaydedilir; anahtar şifreli ve dışa aktarmada yok', async () => {
  const check = vi.fn(async () => {});
  await saveSettings(boss, settings, check);
  expect(check).toHaveBeenCalledWith('openai', 'o-yeni', 'm2', 'https://api.ornek.example/v1');
  const [t] = await db.select().from(teams);
  expect(t).toMatchObject({ provider: 'openai', apiBaseUrl: 'https://api.ornek.example/v1' });
  expect(t.openaiKey).not.toContain('o-yeni');
  expect(await settingsView(boss)).toMatchObject({ hasKey: true, baseUrl: 'https://api.ornek.example/v1' });
  expect(JSON.stringify(await exportData(boss))).not.toContain(t.openaiKey);
});

test('adres değişince kayıtlı anahtar yeni sunucuya gönderilmez', async () => {
  await saveSettings(boss, settings, async () => {});
  const check = vi.fn(async () => {});
  await expect(saveSettings(boss, { ...settings, apiKey: undefined, baseUrl: 'https://baska.example/v1' }, check))
    .rejects.toMatchObject({ code: 'adresanahtar' });
  expect(check).not.toHaveBeenCalled();
});

test('https olmayan adres ve eski sağlayıcının model adı reddedilir', async () => {
  await expect(saveSettings(boss, { ...settings, baseUrl: 'http://ornek.example/v1' }, async () => {})).rejects.toMatchObject({ code: 'adres' });
  delete process.env.OPENAI_MODEL;
  await expect(saveSettings(boss, { ...settings, model: 'test-model' }, async () => {})).rejects.toMatchObject({ code: 'model' });
});

test('uyumlu API seçiliyken web araması sunulmaz', async () => {
  expect(await webProvider(ctx)).toHaveLength(1);
  await useOpenai(LOCAL);
  expect(await webProvider(ctx)).toHaveLength(0);
});
