import { decide } from '../../../../lib/actions';
import { readSlackBody } from '../../../../lib/slack/verify';

const OUTCOME = {
  queued: '✅ Onaylandı, yapılıyor.',
  cancelled: 'Vazgeçildi.',
  denied: 'Bunu yalnız isteyen kişi onaylayabilir.',
  gone: 'Bu onay artık geçerli değil.',
};

export async function POST(req: Request) {
  const raw = await readSlackBody(req);
  if (raw === null) return new Response('imza geçersiz', { status: 401 });
  const payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? '{}');
  const action = payload.actions?.[0];
  if (payload.type !== 'block_actions' || !['approve', 'reject'].includes(action?.action_id))
    return new Response('ok');

  const decision = await decide(action.value, payload.team.id, payload.user.id, action.action_id === 'approve');
  const note = { type: 'context', elements: [{ type: 'plain_text', text: OUTCOME[decision] }] };
  const body =
    decision === 'denied' || decision === 'gone'
      ? { response_type: 'ephemeral', replace_original: false, text: OUTCOME[decision] }
      : {
          replace_original: true,
          text: OUTCOME[decision],
          blocks: [
            ...(payload.message?.blocks ?? []).filter((b: { type: string }) => b.type !== 'actions'),
            note,
          ],
        };
  if (String(payload.response_url).startsWith('https://hooks.slack.com/')) {
    await fetch(payload.response_url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
  }
  return new Response('ok');
}
