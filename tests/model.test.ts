import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../src/db/client';
import { usage } from '../src/db/schema';
import { costUsd } from '../src/lib/ai/cost';
import { BadKeyError, BudgetError, NoKeyError, callModel } from '../src/lib/ai/model';
import { resetDb, seedTeam } from './db';

beforeEach(resetDb);

const req = { system: 's', messages: [{ role: 'user' as const, content: 'x' }], tools: [] };
function fake(...errors: unknown[]) {
  const state = { keys: [] as string[], sent: [] as Record<string, unknown>[] };
  const factory = (apiKey: string) => {
    state.keys.push(apiKey);
    return {
      beta: {
        messages: {
          stream: (params: Record<string, unknown>) => ({
            finalMessage: async () => {
              state.sent.push(params);
              const e = errors.shift();
              if (e) throw e;
              return { content: [], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 1000 } };
            },
          }),
        },
      },
    } as unknown as Anthropic;
  };
  return { factory, state };
}
const apiError = (status: number) => Anthropic.APIError.generate(status, undefined, 'x', new Headers());

test('maliyet dört kalemden hesaplanır', () => {
  expect(
    costUsd(
      { input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 },
      { input: 4, output: 20, cacheRead: 0.2 },
    ),
  ).toBeCloseTo(29.2);
});

test('ekibin anahtarı ve modeliyle çağırır, kullanım yazar', async () => {
  await seedTeam();
  const f = fake();
  await callModel('T1', req, f.factory);
  expect(f.state.keys).toEqual(['sk-test']);
  expect(f.state.sent[0]).toMatchObject({ model: 'test-model', max_tokens: 64000, fallbacks: 'default' });
  const rows = await db.select().from(usage);
  expect(rows).toHaveLength(1);
  expect(rows[0].costUsd).toBeCloseTo(0.024);
});

test('bütçe doluysa model çağrılmaz; geçen ayın harcaması sayılmaz', async () => {
  await seedTeam({ monthlyLimitUsd: 1 });
  const f = fake();
  await db.insert(usage).values({ teamId: 'T1', costUsd: 5, createdAt: new Date('2020-01-01') });
  await callModel('T1', req, f.factory);
  await db.insert(usage).values({ teamId: 'T1', costUsd: 1 });
  await expect(callModel('T1', req, f.factory)).rejects.toThrow(BudgetError);
  expect(f.state.sent).toHaveLength(1);
});

test('başka ekibin harcaması bütçeye sayılmaz', async () => {
  await seedTeam({ monthlyLimitUsd: 1 });
  await db.insert(usage).values({ teamId: 'T2', costUsd: 100 });
  await expect(callModel('T1', req, fake().factory)).resolves.toBeDefined();
});

test('anahtar yoksa NoKeyError', async () => {
  await seedTeam({ anthropicKey: null });
  const f = fake();
  await expect(callModel('T1', req, f.factory)).rejects.toThrow(NoKeyError);
  expect(f.state.sent).toHaveLength(0);
});

test('geçersiz anahtar BadKeyError olur', async () => {
  await seedTeam();
  await expect(callModel('T1', req, fake(apiError(401)).factory)).rejects.toThrow(BadKeyError);
});

test('model ek alanları reddederse onlarsız bir kez daha dener', async () => {
  await seedTeam();
  const f = fake(apiError(400));
  await callModel('T1', req, f.factory);
  expect(f.state.sent).toHaveLength(2);
  for (const k of ['fallbacks', 'betas', 'thinking', 'output_config']) expect(f.state.sent[1]).not.toHaveProperty(k);
});
