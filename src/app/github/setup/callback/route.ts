import { registerGithubApp } from '../../../../lib/connect/github-app';
import { adminForToken } from '../../../../lib/teams';

const cookie = (req: Request, name: string) =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const state = cookie(req, 'vira_gh_setup');
  const admin = await adminForToken(cookie(req, 'vira_session') ?? '');
  const code = q.get('code');
  const ok =
    !!admin && !!state && state === q.get('state') && !!code &&
    (await registerGithubApp(admin, code).then(() => true, () => false));
  return new Response(null, {
    status: 302,
    headers: { location: `${process.env.PUBLIC_URL}${ok ? '/github/connect' : '/ayarlar?hata=github'}` },
  });
}
