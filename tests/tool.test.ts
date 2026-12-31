import { expect, test } from 'vitest';
import { z } from 'zod';
import { toApiTool, type Tool } from '../src/lib/agent/tool';
import { toolsFor } from '../src/lib/tools';

const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C:1' };
const tool = (over: Partial<Tool> = {}): Tool => ({
  name: 'oku', description: 'd', kind: 'read', schema: z.object({ a: z.string() }), run: async () => 'ok', ...over,
});
const provide = (...t: Tool[]) => [async () => t];

test('önizlemesiz yazma aracı reddedilir', async () => {
  await expect(toolsFor(ctx, provide(tool({ kind: 'write' })))).rejects.toThrow(/önizleme/);
});
test('yetkisi olmayan araç listede yoktur', async () => {
  expect(await toolsFor(ctx, provide(tool({ allowed: async () => false })))).toEqual([]);
});
test('aynı adlı iki araç hata verir', async () => {
  await expect(toolsFor(ctx, provide(tool(), tool()))).rejects.toThrow(/iki kez/);
});
test('api tanımı şemayı taşır', () => {
  expect(toApiTool(tool())).toMatchObject({
    name: 'oku', eager_input_streaming: true,
    input_schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
  });
});
