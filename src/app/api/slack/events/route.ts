import { handleEvent } from '../../../../lib/slack/events';
import { readSlackBody } from '../../../../lib/slack/verify';

export async function POST(req: Request) {
  const raw = await readSlackBody(req);
  if (raw === null) return new Response('imza geçersiz', { status: 401 });
  const body = JSON.parse(raw);
  if (body.type === 'url_verification') return Response.json({ challenge: body.challenge });
  if (body.type === 'event_callback') await handleEvent(body.team_id, body.event_id, body.event, body.is_ext_shared_channel === true);
  return new Response('ok');
}
