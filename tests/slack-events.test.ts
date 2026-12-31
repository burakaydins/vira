import { createHmac } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import { POST } from '../src/app/api/slack/events/route';
import { db } from '../src/db/client';
import { jobs } from '../src/db/schema';
import { resetDb } from './db';

process.env.SLACK_SIGNING_SECRET = 'sir';
beforeEach(resetDb);

function post(body: unknown, { secret = 'sir', ago = 0 } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000) - ago);
  const sig = 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex');
  return POST(
    new Request('http://x/api/slack/events', {
      method: 'POST',
      body: raw,
      headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sig },
    }),
  );
}
const event = (ev: Record<string, unknown>, id = 'Ev1') => ({
  type: 'event_callback', team_id: 'T1', event_id: id,
  event: { type: 'app_mention', channel: 'C1', user: 'U1', ts: '1.0', text: '<@UBOT> merhaba', ...ev },
});
const all = () => db.select().from(jobs);

test('etiketleme kuyruğa girer', async () => {
  expect((await post(event({}))).status).toBe(200);
  expect(await all()).toMatchObject([
    { teamId: 'T1', threadKey: 'C1:1.0', kind: 'message', payload: { channel: 'C1', threadTs: '1.0', ts: '1.0', user: 'U1', text: 'merhaba' } },
  ]);
});
test('özel mesaj kuyruğa girer, konu içindeki cevap aynı konuda kalır', async () => {
  await post(event({ type: 'message', channel_type: 'im', channel: 'D1', ts: '2.0', thread_ts: '1.0', text: 'selam' }));
  expect((await all())[0].threadKey).toBe('D1:1.0');
});
test('özel mesajda konu dışı yazışma tek sohbettir', async () => {
  const dm = { type: 'message', channel_type: 'im', channel: 'D1' };
  await post(event({ ...dm, ts: '2.0' }, 'a'));
  await post(event({ ...dm, ts: '3.0' }, 'b'));
  expect((await all()).map((j) => j.threadKey)).toEqual(['D1', 'D1']);
});
test('aynı olay iki kez gelirse tek iş olur', async () => {
  await post(event({}));
  await post(event({}));
  expect(await all()).toHaveLength(1);
});
test('bot mesajı, düzenleme ve kanal mesajı işlenmez', async () => {
  await post(event({ bot_id: 'B1' }, 'a'));
  await post(event({ type: 'message', channel_type: 'im', subtype: 'message_changed' }, 'b'));
  await post(event({ type: 'message', channel_type: 'channel' }, 'c'));
  expect(await all()).toHaveLength(0);
});
test('yanlış imza ve eski istek reddedilir', async () => {
  expect((await post(event({}), { secret: 'yanlis' })).status).toBe(401);
  expect((await post(event({}), { ago: 600 })).status).toBe(401);
  expect(await all()).toHaveLength(0);
});
test('url doğrulamasına cevap verir', async () => {
  expect(await (await post({ type: 'url_verification', challenge: 'abc' })).json()).toEqual({ challenge: 'abc' });
});
