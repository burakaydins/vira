import { randomBytes } from 'node:crypto';

export async function GET() {
  const state = randomBytes(16).toString('hex');
  return new Response(null, {
    status: 302,
    headers: {
      location: `https://github.com/apps/${process.env.GITHUB_APP_SLUG}/installations/new?state=${state}`,
      'set-cookie': `vira_gh_state=${state}; HttpOnly; SameSite=Lax; Path=/github; Max-Age=900${process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : ''}`,
    },
  });
}
