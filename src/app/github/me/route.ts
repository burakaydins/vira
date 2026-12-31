import { randomBytes } from 'node:crypto';
import { githubApp } from '../../../lib/connect/github-app';
import { githubLinkOwner } from '../../../lib/connect/github-user';

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get('k') ?? '';
  const app = await githubApp();
  if (!app || !/^[0-9a-f]{64}$/.test(token) || !(await githubLinkOwner(token)))
    return new Response('Bağlantının süresi dolmuş.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const state = randomBytes(16).toString('hex');
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: app.clientId,
    state,
    redirect_uri: `${process.env.PUBLIC_URL}/github/callback`,
  }).toString();
  const flags = `HttpOnly; SameSite=Lax; Path=/github; Max-Age=900${process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : ''}`;
  const headers = new Headers({ location: url.toString(), 'referrer-policy': 'no-referrer' });
  headers.append('set-cookie', `vira_gh_user=${state}; ${flags}`);
  headers.append('set-cookie', `vira_gh_link=${token}; ${flags}`);
  return new Response(null, { status: 302, headers });
}
