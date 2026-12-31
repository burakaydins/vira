import { OtherWorkspaceError, installTeam, isAdmin, startSession } from '../../../lib/teams';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const state = /(?:^|;\s*)vira_state=([a-z0-9]+)/.exec(req.headers.get('cookie') ?? '')?.[1];
  const fail = () => new Response('Kurulum tamamlanamadı. /slack/install adresinden tekrar dene.', { status: 400 });
  if (!state || state !== q.get('state') || !q.get('code')) return fail();

  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    body: new URLSearchParams({
      code: q.get('code')!,
      client_id: process.env.SLACK_CLIENT_ID!,
      client_secret: process.env.SLACK_CLIENT_SECRET!,
      redirect_uri: `${process.env.PUBLIC_URL}/slack/callback`,
    }),
  });
  const data = await res.json();
  if (!data.ok) return fail();

  const a = { teamId: data.team.id as string, userId: data.authed_user.id as string };
  try {
    await installTeam({ teamId: a.teamId, name: data.team.name, botToken: data.access_token, installer: a.userId });
  } catch (e) {
    if (!(e instanceof OtherWorkspaceError)) throw e;
    return new Response('Bu Vira kurulumu başka bir Slack alanına bağlı. Kendi sunucuna ayrıca kur.', { status: 403 });
  }

  const headers = new Headers({ location: `${process.env.PUBLIC_URL}/ayarlar` });
  if (await isAdmin(a.teamId, a.userId)) {
    const secure = process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : '';
    headers.append('set-cookie', `vira_session=${await startSession(a)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${secure}`);
  }
  return new Response(null, { status: 302, headers });
}
