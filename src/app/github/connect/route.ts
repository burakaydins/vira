import { randomBytes } from 'node:crypto';
import { githubApp } from '../../../lib/connect/github-app';

export async function GET() {
  const app = await githubApp();
  if (!app) return new Response(null, { status: 302, headers: { location: `${process.env.PUBLIC_URL}/github/setup` } });
  const state = randomBytes(16).toString('hex');
  return new Response(null, {
    status: 302,
    headers: {
      location: `https://github.com/apps/${app.slug}/installations/new?state=${state}`,
      'set-cookie': `vira_gh_state=${state}; HttpOnly; SameSite=Lax; Path=/github; Max-Age=900${process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : ''}`,
    },
  });
}
