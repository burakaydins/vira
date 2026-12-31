import { eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { teams, threads, usage } from '../src/db/schema';
import { GeminiRejected, geminiMessage } from '../src/lib/ai/gemini';
import { BadKeyError, RateError, callModel } from '../src/lib/ai/model';
import { seal } from '../src/lib/crypto';
import { installTeam, saveSettings } from '../src/lib/teams';
import { resetDb, seedTeam } from './db';

Object.assign(process.env, {
  DEFAULT_MODEL: 'claude-x', DEFAULT_INPUT_USD_PER_MTOK: '4', DEFAULT_OUTPUT_USD_PER_MTOK: '20',
  DEFAULT_CACHE_READ_USD_PER_MTOK: '0.2', GEMINI_MODEL: 'gem-x', GEMINI_INPUT_USD_PER_MTOK: '1.5',
  GEMINI_OUTPUT_USD_PER_MTOK: '7.5', GEMINI_CACHE_READ_USD_PER_MTOK: '0.075',
});
beforeEach(resetDb);

const reply = (parts: unknown[], extra: object = {}) =>
  Response.json({
    candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
    ...extra,
  });
const tool = { name: 'oku', description: 'd', input_schema: { type: 'object' as const, properties: {} } };
const req = { system: 'sistem', messages: [{ role: 'user' as const, content: 'selam' }], tools: [tool] };
const noWait = async () => {};

test('istek Gemini biçimine çevrilir, anahtar yalnız başlıkta gider', async () => {
  const f = vi.fn(async () => reply([{ text: 'merhaba' }]));
  const res = await geminiMessage('k-gizli', 'gem-x', req, f as never, noWait);
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gem-x:generateContent');
  expect(url).not.toContain('k-gizli');
  expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k-gizli');
  const body = JSON.parse(init.body as string);
  expect(body.systemInstruction.parts[0].text).toBe('sistem');
  expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'selam' }] }]);
  expect(body.tools[0].functionDeclarations[0]).toEqual({ name: 'oku', description: 'd', parametersJsonSchema: tool.input_schema });
  expect(res.content).toEqual([{ type: 'text', text: 'merhaba' }]);
  expect(res.stop_reason).toBe('end_turn');
  expect(res.usage).toMatchObject({ input_tokens: 60, cache_read_input_tokens: 40, output_tokens: 15 });
});

test('araç çağrısının imzası saklanıp sonucuyla birlikte geri gönderilir', async () => {
  const f = vi.fn(async () =>
    reply([{ text: 'düşünce', thought: true }, { functionCall: { id: 'c1', name: 'oku', args: { a: 1 } }, thoughtSignature: 'imza' }]),
  );
  const res = await geminiMessage('k', 'gem-x', req, f as never, noWait);
  expect(res.stop_reason).toBe('tool_use');
  expect(res.content).toMatchObject([{ type: 'tool_use', id: 'c1', name: 'oku', input: { a: 1 } }]);
  await geminiMessage('k', 'gem-x', {
    ...req,
    messages: [
      ...req.messages,
      { role: 'assistant', content: res.content as never },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'sonuç' }] },
    ],
  }, f as never, noWait);
  const body = JSON.parse((f.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
  expect(body.contents[1]).toEqual({ role: 'model', parts: [{ functionCall: { id: 'c1', name: 'oku', args: { a: 1 } }, thoughtSignature: 'imza' }] });
  expect(body.contents[2]).toEqual({ role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'oku', response: { output: 'sonuç' } } }] });
});

test('güvenlik engeli ve yarıda kesilme araç çalıştırmaz', async () => {
  const cut = vi.fn(async () => reply([{ functionCall: { name: 'oku', args: {} } }], { candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] }));
  expect((await geminiMessage('k', 'm', req, cut as never, noWait)).stop_reason).toBe('max_tokens');
  const blocked = vi.fn(async () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }));
  expect((await geminiMessage('k', 'm', req, blocked as never, noWait)).stop_reason).toBe('refusal');
});

const error = (status: number, body: object = {}) => vi.fn(async () => Response.json({ error: body }, { status }));

test('geçersiz anahtar, dolu kota ve reddedilen istek ayrı hata olur', async () => {
  const bad = error(400, { details: [{ reason: 'API_KEY_INVALID' }] });
  await expect(geminiMessage('k', 'm', req, bad as never, noWait)).rejects.toBeInstanceOf(BadKeyError);
  const full = error(429);
  await expect(geminiMessage('k', 'm', req, full as never, noWait)).rejects.toBeInstanceOf(RateError);
  expect(full).toHaveBeenCalledTimes(3);
  await expect(geminiMessage('k', 'm', req, error(400) as never, noWait)).rejects.toBeInstanceOf(GeminiRejected);
});

test('Gemini seçili ekip kendi Gemini anahtarıyla çağırır ve harcama yazılır', async () => {
  await seedTeam({ provider: 'gemini', geminiKey: seal('g-key', 'team:T1:gemini'), model: 'gem-x', inputUsdPerMTok: 1_000_000, outputUsdPerMTok: 0, cacheReadUsdPerMTok: 0 });
  const f = vi.fn(async () => reply([{ text: 'ok' }]));
  vi.stubGlobal('fetch', f);
  await callModel('T1', req, () => { throw new Error('Claude çağrılmamalı'); });
  vi.unstubAllGlobals();
  expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ 'x-goog-api-key': 'g-key' });
  expect((await db.select().from(usage))[0].costUsd).toBe(60);
});

test('sağlayıcı değişince o sağlayıcının model ve fiyatları gelir, konu hafızası sıfırlanır', async () => {
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U1' });
  const [before] = await db.select().from(teams);
  expect(before.provider).toBe('anthropic');
  await db.insert(threads).values({ teamId: 'T1', threadKey: 'C', fingerprint: 'f', messages: [] });
  const admin = { teamId: 'T1', userId: 'U1' };
  const form = {
    provider: 'gemini' as const, apiKey: 'g-yeni', model: before.model, monthlyLimitUsd: 5,
    inputUsdPerMTok: before.inputUsdPerMTok, outputUsdPerMTok: before.outputUsdPerMTok, cacheReadUsdPerMTok: before.cacheReadUsdPerMTok,
  };
  const check = vi.fn(async () => {});
  await saveSettings(admin, form, check);
  expect(check).toHaveBeenCalledWith('gemini', 'g-yeni', 'gem-x');
  const [t] = await db.select().from(teams).where(eq(teams.id, 'T1'));
  expect(t).toMatchObject({ provider: 'gemini', model: 'gem-x', inputUsdPerMTok: 1.5, outputUsdPerMTok: 7.5, monthlyLimitUsd: 5 });
  expect(t.geminiKey).not.toContain('g-yeni');
  expect((await db.select().from(threads))[0].fingerprint).toBe('');
});

test('servis yoğunsa (503) sınır hatası gibi anlaşılır mesaj için ayrılır', async () => {
  const busy = error(503);
  await expect(geminiMessage('k', 'm', req, busy as never, noWait)).rejects.toBeInstanceOf(RateError);
  expect(busy).toHaveBeenCalledTimes(3);
});
