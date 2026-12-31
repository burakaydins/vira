import { connectGithub } from '../../../lib/connect/github';
import { adminForToken } from '../../../lib/teams';

const cookie = (req: Request, name: string) =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const state = cookie(req, 'vira_gh_state');
  const admin = await adminForToken(cookie(req, 'vira_session') ?? '');
  const ok =
    !!admin && !!state && state === q.get('state') && !!q.get('code') &&
    (await connectGithub(admin, q.get('code')!, Number(q.get('installation_id'))).catch(() => false));
  return new Response(null, {
    status: 302,
    headers: { location: `${process.env.PUBLIC_URL}/ayarlar?${ok ? 'ok=1' : 'hata=github'}` },
  });
}
