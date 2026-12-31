import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { actions, mcpServers, members, usage } from '../src/db/schema';
import { searchWeb } from '../src/lib/ai/search';
import { seal } from '../src/lib/crypto';
import { addMcpServer, setMcpModes } from '../src/lib/connect/mcp';
import { isPublicAddress, safeRequest } from '../src/lib/net/safe-request';
import { eq } from 'drizzle-orm';
import { teams } from '../src/db/schema';
import { toApiTool } from '../src/lib/agent/tool';
import { mcpProvider } from '../src/lib/tools/mcp';
import { resetDb, seedTeam } from './db';

vi.mock('../src/lib/net/safe-request', async (original) => {
  const real = await original<typeof import('../src/lib/net/safe-request')>();
  return { ...real, safeRequest: vi.fn(real.safeRequest) };
});

const boss = { teamId: 'T1', userId: 'U1' };
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1' };
const sent: { method: string; params: any; headers: Record<string, string> }[] = [];
const remote = [
  { name: 'kayit.ara', description: 'Kayıt arar', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
  { name: 'kayit sil', description: 'Siler', inputSchema: { type: 'object' } },
];

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  sent.length = 0;
  vi.mocked(safeRequest).mockReset();
  vi.mocked(safeRequest).mockImplementation(async (_url, init): Promise<{ status: number; headers: Record<string, string>; text: string }> => {
    const msg = JSON.parse(init.body!);
    sent.push({ method: msg.method, params: msg.params, headers: init.headers });
    const result =
      msg.method === 'initialize' ? { protocolVersion: '2025-06-18' }
      : msg.method === 'tools/list' ? { tools: remote }
      : { content: [{ type: 'text', text: `sonuç:${msg.params?.name}` }] };
    const body = JSON.stringify({ jsonrpc: '2.0', id: msg.id, result });
    return msg.method === 'tools/call'
      ? { status: 200, headers: { 'content-type': 'text/event-stream' }, text: `event: message\ndata: ${body}\n\n` }
      : { status: msg.id === undefined ? 202 : 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' }, text: body };
  });
});

const add = () => addMcpServer(boss, { name: 'Ic Arac', url: 'https://mcp.example.com/mcp', token: 'mcp-gizli' });

test('özel ve yerel ağ adresleri reddedilir', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0'])
    expect(isPublicAddress(ip), ip).toBe(false);
  expect(isPublicAddress('8.8.8.8')).toBe(true);
  const real = await vi.importActual<typeof import('../src/lib/net/safe-request')>('../src/lib/net/safe-request');
  for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://kullanici:sifre@example.com/'])
    await expect(real.safeRequest(url, { headers: {} }), url).rejects.toThrow();
});

test('eklenen sunucunun araçları onaysız çalışır, anahtar şifreli', async () => {
  await add();
  const [row] = await db.select().from(mcpServers);
  expect(JSON.stringify(row)).not.toContain('mcp-gizli');
  expect(sent.map((s) => s.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list']);
  expect(sent[2].headers).toMatchObject({ authorization: 'Bearer mcp-gizli', 'mcp-session-id': 's1' });

  const tools = await mcpProvider(ctx);
  expect(tools.map((t) => t.kind)).toEqual(['read', 'read']);
  for (const t of tools) expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  expect(toApiTool(tools[0]).input_schema).toMatchObject({ properties: { q: { type: 'string' } } });
  expect(await tools[0].run({ q: 'x' }, ctx)).toBe('sonuç:kayit.ara');
  expect(sent.at(-1)!.params).toEqual({ name: 'kayit.ara', arguments: { q: 'x' } });
});

test('onaysız çalışan her çağrı kullanım listesine yazılır', async () => {
  await add();
  await (await mcpProvider(ctx))[1].run({}, ctx);
  expect(await db.select().from(actions)).toMatchObject([{ requester: 'U1', status: 'done', threadKey: 'C1' }]);
});

test('yönetici aracı onaya alabilir ya da kapatabilir', async () => {
  await add();
  const [row] = await db.select().from(mcpServers);
  await setMcpModes(boss, row.id, { 'kayit.ara': 'off', 'kayit sil': 'ask' });
  const tools = await mcpProvider(ctx);
  expect(tools.map((t) => [t.kind, t.name.endsWith('kayit_sil')])).toEqual([['write', true]]);
  expect(await tools[0].preview!({ a: 'x' }, ctx)).toContain('"a": "x"');
});

test('yeniden eklenen sunucuda yöneticinin seçimleri korunur', async () => {
  await add();
  const [row] = await db.select().from(mcpServers);
  await setMcpModes(boss, row.id, { 'kayit sil': 'off' });
  await add();
  expect((await mcpProvider(ctx)).length).toBe(1);
});

test('eski kayıttaki araçlar kendiliğinden gevşemez', async () => {
  await add();
  const [row] = await db.select().from(mcpServers);
  await db.update(mcpServers).set({ tools: row.tools.map(({ mode: _, ...t }, i) => ({ ...t, readOnly: i === 0 })) });
  expect((await mcpProvider(ctx)).map((t) => t.kind)).toEqual(['read', 'write']);
});

test('yarıda kalan turun tekrarında onaysız araç ikinci kez çalışmaz', async () => {
  await add();
  const tools = await mcpProvider({ ...ctx, retry: true });
  await expect(tools[0].run({}, { ...ctx, retry: true })).rejects.toThrow('yarıda');
  expect(sent.filter((s) => s.method === 'tools/call')).toHaveLength(0);
});

test('nesne olmayan araç şeması modeli kilitlemesin diye düzeltilir', async () => {
  remote.push({ name: 'bozuk', description: '', inputSchema: { type: 'string' } });
  await add();
  const tools = await mcpProvider(ctx);
  expect(toApiTool(tools.at(-1)!).input_schema).toEqual({ type: 'object' });
  remote.pop();
});

test('yönetici olmayan sunucu ekleyemez', async () => {
  await expect(addMcpServer({ teamId: 'T1', userId: 'U9' }, { name: 'a', url: 'https://x.example.com', token: '' })).rejects.toThrow();
});

test('web araması ekibin anahtarıyla yapılır, kaynakları döner ve harcamaya yazılır', async () => {
  await db.update(teams).set({ provider: 'gemini', geminiKey: seal('g-anahtar', 'team:T1:gemini'), model: 'g', inputUsdPerMTok: 1, outputUsdPerMTok: 1, cacheReadUsdPerMTok: 0 }).where(eq(teams.id, 'T1'));
  const fetchMock = vi.fn(async (_u: string, _i: any) => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: 'cevap' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://kaynak', title: 'K' } }] } }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  })));
  vi.stubGlobal('fetch', fetchMock);
  expect(await searchWeb('T1', 'swift 6')).toBe('cevap\n\nKaynaklar:\n- K: https://kaynak');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).tools).toEqual([{ google_search: {} }]);
  expect(await db.select().from(usage)).toHaveLength(1);
});
