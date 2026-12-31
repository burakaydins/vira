import { generateKeyPairSync } from 'node:crypto';
import { createHmac } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { POST as events } from '../src/app/api/slack/events/route';
import { db } from '../src/db/client';
import { actions, connections, jobs, members } from '../src/db/schema';
import { decide, propose } from '../src/lib/actions';
import { loadThread } from '../src/lib/agent/history';
import type { Tool } from '../src/lib/agent/tool';
import { runTurn } from '../src/lib/agent/turn';
import { connectGithub } from '../src/lib/connect/github';
import { seal } from '../src/lib/crypto';
import { claim, enqueue } from '../src/lib/queue';
import { installTeam, linkTeam, createLoginLink } from '../src/lib/teams';
import { appStoreProvider } from '../src/lib/tools/appstore';
import { handleJob } from '../src/worker/handle';
import { resetDb, seedTeam } from './db';
import { fakeSlack } from './fake-slack';

Object.assign(process.env, {
  SLACK_SIGNING_SECRET: 'sir', PUBLIC_URL: 'https://vira.test', DEFAULT_MODEL: 'm',
  DEFAULT_INPUT_USD_PER_MTOK: '4', DEFAULT_OUTPUT_USD_PER_MTOK: '20', DEFAULT_CACHE_READ_USD_PER_MTOK: '0.2',
});
beforeEach(async () => {
  await resetDb();
  vi.unstubAllGlobals();
});

const usage = { input_tokens: 1, output_tokens: 1 };
const say = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage });
const ctx = { teamId: 'T1', userId: 'U1', threadKey: 'C1:1.0' };
const message = { channel: 'C1', threadTs: '1.0', ts: '1.0', user: 'U1', text: 'selam' };
const queueMessage = (payload: object = {}) =>
  enqueue({ teamId: 'T1', threadKey: 'C1:1.0', dedupeKey: 'e', kind: 'message', payload: { ...message, ...payload } });
const expire = () => db.update(jobs).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(jobs.status, 'running'));
const jobStatus = async () => (await db.select().from(jobs))[0].status;

test('Slack’e yazılamayan cevap saklanır, model yeniden çağrılmadan gönderilir', async () => {
  await seedTeam();
  await queueMessage();
  const s = fakeSlack();
  s.api.post.mockRejectedValueOnce(new Error('slack 500'));
  const call = vi.fn(async () => say('cevap'));
  const deps = { slack: s.slack, call: call as never, providers: [] };
  await handleJob((await claim())!, deps);
  expect(await jobStatus()).toBe('running');
  expect(await claim()).toBeNull();
  await expire();
  await handleJob((await claim())!, deps);
  expect(call).toHaveBeenCalledTimes(1);
  expect(s.texts().at(-1)).toBe('cevap');
  expect(await jobStatus()).toBe('done');
});

test('onaylanan işin sonucu yazılamazsa iş tekrarlanmadan sonuç yeniden gönderilir', async () => {
  await seedTeam();
  const run = vi.fn(async () => 'açıldı');
  const tool: Tool = { name: 'create', description: 'd', kind: 'write', schema: z.object({}), preview: async () => 'p', run };
  const s = fakeSlack();
  await propose(ctx, tool, {}, s.api);
  const [a] = await db.select().from(actions);
  await decide(a.id, 'T1', 'U1', true);
  s.api.post.mockRejectedValueOnce(new Error('slack 429'));
  const deps = { slack: s.slack, call: vi.fn() as never, providers: [async () => [tool]] };
  await handleJob((await claim())!, deps);
  await expire();
  await handleJob((await claim())!, deps);
  expect(run).toHaveBeenCalledTimes(1);
  expect(s.texts().at(-1)).toBe('açıldı');
  expect(await jobStatus()).toBe('done');
});

function turnDeps(replies: unknown[], tools: Tool[] = []) {
  const sent: any[] = [];
  const propose = vi.fn(async () => {});
  const call = vi.fn(async (req: unknown) => {
    sent.push(structuredClone(req));
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next as never;
  });
  return { sent, propose, call, tools };
}
const write = (allowed?: () => Promise<boolean>): Tool => ({
  name: 'create', description: 'd', kind: 'write', schema: z.object({}), preview: async () => 'p', run: async () => 'ok', allowed,
});

test('yetkileri farklı iki kişi aynı konuda hafızayı silmez, yetkisiz kişi kart çıkaramaz', async () => {
  const tool = write();
  tool.allowed = async (c) => c.userId === 'U1';
  const d = turnDeps([say('bir'), { content: [{ type: 'tool_use', id: 't', name: 'create', input: {} }], stop_reason: 'tool_use', usage }, say('iki')], [tool]);
  await runTurn(ctx, 'a', d);
  await runTurn({ ...ctx, userId: 'U2' }, 'b', d);
  expect(d.sent[1].messages).toHaveLength(3);
  expect(d.propose).not.toHaveBeenCalled();
  expect(d.sent[2].messages.at(-1).content[0].is_error).toBe(true);
});

test('yedek modele geçilen cevapta yarıda bırakılan araç çağrısı çalışmaz ve saklanmaz', async () => {
  const d = turnDeps(
    [
      {
        content: [
          { type: 'thinking', thinking: '', signature: 'x' },
          { type: 'tool_use', id: 'eski', name: 'create', input: {} },
          { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } },
          { type: 'text', text: 'devam' },
        ],
        stop_reason: 'end_turn',
        usage,
      },
    ],
    [write()],
  );
  expect(await runTurn(ctx, 'x', d)).toBe('devam');
  expect(d.propose).not.toHaveBeenCalled();
  const saved = JSON.stringify((await loadThread('T1', 'C1:1.0')).messages);
  expect(saved).not.toContain('eski');
  expect(saved).not.toContain('thinking');
});

test('boş cevap geçmişe yazılmaz', async () => {
  const d = turnDeps([{ content: [], stop_reason: 'end_turn', usage }, say('ok')]);
  await runTurn(ctx, 'bir', d);
  await runTurn(ctx, 'iki', d);
  expect(d.sent[1].messages).toHaveLength(1);
});

test('geçmiş reddedilirse yeni konu olarak bir kez daha denenir ve söylenir', async () => {
  const bad = Anthropic.APIError.generate(400, undefined, 'x', new Headers());
  const d = turnDeps([say('bir'), bad, say('iki')]);
  await runTurn(ctx, 'a', d);
  const out = await runTurn(ctx, 'b', d);
  expect(out).toContain('iki');
  expect(out).toContain('yeni konu');
  expect(d.sent[2].messages).toHaveLength(1);
});

const post = (body: object) => {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = 'v0=' + createHmac('sha256', 'sir').update(`v0:${ts}:${raw}`).digest('hex');
  return events(new Request('http://x', { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sig } }));
};
const event = (over: object = {}, body: object = {}, id = 'E') => ({
  type: 'event_callback', team_id: 'T1', event_id: id, ...body,
  event: { type: 'app_mention', channel: 'C1', user: 'U1', ts: '1.0', text: 'x', ...over },
});

test.each([
  ['paylaşılan kanal', {}, { is_ext_shared_channel: true }],
  ['başka şirketten kişi', { user_team: 'T9' }, {}],
])('%s: model çağrılmaz, nedeni söylenir', async (_n, over, body) => {
  await seedTeam();
  await post(event(over, body));
  const s = fakeSlack();
  const call = vi.fn();
  await handleJob((await claim())!, { slack: s.slack, call: call as never, providers: [] });
  expect(call).not.toHaveBeenCalled();
  expect(s.texts()[0]).toContain('Şirket dışı');
});

test('“kanala da gönder” ile yazılan cevap işlenir, Slack kaçışları çözülür', async () => {
  await post(event({ type: 'message', channel_type: 'im', channel: 'D1', subtype: 'thread_broadcast', text: 'Array&lt;Int&gt; &amp;amp;' }));
  expect((await db.select().from(jobs))[0].payload).toMatchObject({ text: 'Array<Int> &amp;' });
});

test('giriş sayfası bağlantıyı harcamadan ekip adını verir', async () => {
  await installTeam({ teamId: 'T1', name: 'Ekip Adı', botToken: 'x', installer: 'U1' });
  const token = new URL(await createLoginLink('T1', 'U1')).searchParams.get('k')!;
  expect(await linkTeam(token)).toBe('Ekip Adı');
  expect(await linkTeam(token)).toBe('Ekip Adı');
  expect(await linkTeam('yok')).toBeNull();
});

test.each([
  ['kişisel, başkasının', { login: 'baska', type: 'User' }, null, false],
  ['kişisel, kendisinin', { login: 'Ben', type: 'User' }, null, true],
  ['kurum, düz üye', { login: 'org', type: 'Organization' }, 'member', false],
  ['kurum, yönetici', { login: 'org', type: 'Organization' }, 'admin', true],
])('GitHub kurulumu (%s) yalnız sahibi ya da kurum yöneticisince bağlanır', async (_n, account, role, ok) => {
  Object.assign(process.env, { GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'vira', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's', GITHUB_APP_PRIVATE_KEY: 'k' });
  await installTeam({ teamId: 'T1', name: 'E', botToken: 'x', installer: 'U1' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('access_token')) return Response.json({ access_token: 'g' });
    if (url.includes('/user/installations')) return Response.json({ installations: [{ id: 5, account }] });
    if (url.includes('/user/memberships/orgs/'))
      return role ? Response.json({ state: 'active', role }) : new Response('{}', { status: 404 });
    return Response.json({ login: 'ben' });
  }));
  expect(await connectGithub({ teamId: 'T1', userId: 'U1' }, 'c', 5)).toBe(ok);
});

test('yorum cevaplama kartı var olan cevabın değişeceğini gösterir', async () => {
  await seedTeam();
  const p8 = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  await db.insert(connections).values({ teamId: 'T1', kind: 'appstore', secret: seal(p8, 'team:T1:appstore'), config: { issuerId: 'i', keyId: 'k' } });
  await db.insert(members).values({ teamId: 'T1', slackUserId: 'U1', canReplyReviews: true });
  vi.stubGlobal('fetch', vi.fn(async () =>
    Response.json({
      data: { id: 'r', attributes: { rating: 1, territory: 'TUR', body: 'b' } },
      included: [{ type: 'customerReviewResponses', attributes: { responseBody: 'eski cevap' } }],
    })));
  const tool = (await appStoreProvider(ctx)).find((t) => t.name === 'asc_reply_review')!;
  const preview = await tool.preview!({ reviewId: 'r', response: 'yeni' }, ctx);
  expect(preview).toContain('eski cevap');
  expect(preview).toContain('değişecek');
});
