import { beforeEach, expect, test, vi } from 'vitest';
import { db } from '../src/db/client';
import { mcpServers, members } from '../src/db/schema';
import { finishMcp, startMcp } from '../src/lib/connect/mcp-oauth';
import { safeRequest } from '../src/lib/net/safe-request';
import { mcpProvider } from '../src/lib/tools/mcp';
import { resetDb, seedTeam } from './db';

vi.mock('../src/lib/net/safe-request', async (original) => {
  const real = await original<typeof import('../src/lib/net/safe-request')>();
  return { ...real, safeRequest: vi.fn() };
});

process.env.PUBLIC_URL = 'https://vira.test';
const boss = { teamId: 'T1', userId: 'U1' };
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1' };
const forms: Record<string, string>[] = [];
let token = 't1';

beforeEach(async () => {
  await resetDb();
  await seedTeam();
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', isAdmin: true });
  forms.length = 0;
  token = 't1';
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    ({ status, headers: { 'content-type': 'application/json', ...headers }, text: JSON.stringify(body) });
  vi.mocked(safeRequest).mockImplementation(async (url, init) => {
    if (url === 'https://mcp.ornek.app/mcp') {
      if (init.headers.authorization !== `Bearer ${token}`)
        return json(401, {}, { 'www-authenticate': 'Bearer resource_metadata="https://mcp.ornek.app/.well-known/oauth-protected-resource/mcp", scope="read"' });
      const msg = JSON.parse(init.body!);
      const result = msg.method === 'tools/list' ? { tools: [{ name: 'ara', inputSchema: { type: 'object' } }] }
        : msg.method === 'tools/call' ? { content: [{ type: 'text', text: 'tamam' }] } : {};
      return json(msg.id === undefined ? 202 : 200, { jsonrpc: '2.0', id: msg.id, result });
    }
    if (url.endsWith('/.well-known/oauth-protected-resource/mcp')) return json(200, { authorization_servers: ['https://auth.ornek.app'] });
    if (url === 'https://auth.ornek.app/.well-known/oauth-authorization-server')
      return json(200, { authorization_endpoint: 'https://auth.ornek.app/authorize', token_endpoint: 'https://auth.ornek.app/token', registration_endpoint: 'https://auth.ornek.app/register' });
    if (url === 'https://auth.ornek.app/register') return json(201, { client_id: 'kayitli' });
    if (url === 'https://auth.ornek.app/token') {
      const form = Object.fromEntries(new URLSearchParams(init.body));
      forms.push(form);
      if (form.grant_type === 'refresh_token') token = 't2';
      return json(200, { access_token: token, refresh_token: 'yenile', expires_in: form.grant_type === 'refresh_token' ? 3600 : 1 });
    }
    return json(404, {});
  });
});

test('MCP: tek tık; kayıt, izin, anahtar ve yenileme kendiliğinden', async () => {
  const started = await startMcp(boss, { name: 'Ornek', url: 'https://mcp.ornek.app/mcp', token: '' });
  if (!('url' in started)) throw new Error('izin sayfası bekleniyordu');
  const q = new URL(started.url).searchParams;
  expect(q.get('client_id')).toBe('kayitli');
  expect(q.get('code_challenge_method')).toBe('S256');
  expect(q.get('scope')).toBe('read');
  expect(q.get('redirect_uri')).toBe('https://vira.test/baglanti/mcp/geri');

  await finishMcp(boss, started.cookie, q.get('state')!, 'kod');
  expect(forms[0]).toMatchObject({ grant_type: 'authorization_code', code: 'kod', client_id: 'kayitli' });
  expect(forms[0].code_verifier.length).toBeGreaterThan(40);
  const [row] = await db.select().from(mcpServers);
  expect(JSON.stringify(row)).not.toContain('yenile');

  const [tool] = await mcpProvider(ctx);
  expect(tool.kind).toBe('write');
  expect(await tool.run({}, ctx)).toBe('tamam');
  expect(forms.at(-1)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'yenile' });
});

test('MCP: uydurma durum değeri reddedilir', async () => {
  const started = await startMcp(boss, { name: 'Ornek', url: 'https://mcp.ornek.app/mcp', token: '' });
  if (!('url' in started)) throw new Error('izin sayfası bekleniyordu');
  await expect(finishMcp(boss, started.cookie, 'uydurma', 'kod')).rejects.toThrow();
  expect(forms).toEqual([]);
});
