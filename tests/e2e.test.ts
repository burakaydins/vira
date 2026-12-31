import { createHmac, generateKeyPairSync } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { POST as events } from '../src/app/api/slack/events/route';
import { POST as interactions } from '../src/app/api/slack/interactions/route';
import { db } from '../src/db/client';
import { actions, connections } from '../src/db/schema';
import { callModel } from '../src/lib/ai/model';
import { claim } from '../src/lib/queue';
import { slack } from '../src/lib/slack/api';
import { handleJob } from '../src/worker/handle';
import { resetDb, seedTeam } from './db';

Object.assign(process.env, {
  SLACK_SIGNING_SECRET: 'sir', GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'vira', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's',
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) as string,
});
beforeEach(resetDb);

const signed = (url: string, raw: string) => {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = 'v0=' + createHmac('sha256', 'sir').update(`v0:${ts}:${raw}`).digest('hex');
  return new Request(url, { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sig } });
};

test('istek → onay kartı → onay → GitHub’a tek POST, başka ekibe dokunulmaz', async () => {
  for (const [id, installationId] of [['T1', 5], ['T2', 6]] as const) {
    await seedTeam({ id });
    await db.insert(connections).values({ teamId: id, kind: 'github', secret: '-', config: { installationId } });
  }
  const calls: { method: string; url: string; body: any; auth: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? 'GET', url, body: init?.body, auth: new Headers(init?.headers).get('authorization') ?? '' });
    if (url.includes('/access_tokens')) return Response.json({ token: 't' });
    if (url.includes('/installation/repositories')) return Response.json({ repositories: [{ full_name: 'ekip/app' }] });
    if (url.endsWith('/issues')) return Response.json({ html_url: 'https://github.com/ekip/app/issues/1' });
    return Response.json({ ok: true });
  }));

  const replies = [
    { content: [{ type: 'tool_use', id: 'u', name: 'github_create_issue', input: { repo: 'ekip/app', title: 'Çökme', body: 'b' } }], stop_reason: 'tool_use' },
    { content: [{ type: 'text', text: 'Onayını bekliyorum.' }], stop_reason: 'end_turn' },
  ];
  const model = () => ({ beta: { messages: { stream: () => ({ finalMessage: async () => ({ ...replies.shift(), usage: { input_tokens: 1, output_tokens: 1 } }) }) } } });
  const deps = { slack, call: (team: string, req: any) => callModel(team, req, model as never) };
  const work = async () => handleJob((await claim())!, deps);
  const issuePosts = () => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues'));

  await events(signed('http://x/api/slack/events', JSON.stringify({
    type: 'event_callback', team_id: 'T1', event_id: 'E1',
    event: { type: 'app_mention', channel: 'C1', user: 'U1', ts: '1.0', text: '<@B> iş aç' },
  })));
  await work();
  expect(issuePosts()).toHaveLength(0);
  expect(calls.some((c) => c.body?.includes?.('Onayla'))).toBe(true);

  const [action] = await db.select().from(actions);
  const payload = { type: 'block_actions', team: { id: 'T1' }, user: { id: 'U1' }, actions: [{ action_id: 'approve', value: action.id }] };
  const click = () => interactions(signed('http://x/api/slack/interactions', new URLSearchParams({ payload: JSON.stringify(payload) }).toString()));
  await click();
  await click();
  await work();
  expect(await claim()).toBeNull();
  expect(issuePosts()).toHaveLength(1);
  expect(calls.some((c) => c.url.includes('/installations/6/'))).toBe(false);
  expect((await db.select().from(actions))[0].status).toBe('done');
});
