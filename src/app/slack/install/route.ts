import { randomBytes } from 'node:crypto';

export const SCOPES = 'app_mentions:read,channels:history,chat:write,groups:history,im:history,im:write,reactions:write';

export async function GET() {
  const state = randomBytes(16).toString('hex');
  const url = new URL('https://slack.com/oauth/v2/authorize');
  url.search = new URLSearchParams({
    client_id: process.env.SLACK_CLIENT_ID!,
    scope: SCOPES,
    redirect_uri: `${process.env.PUBLIC_URL}/slack/callback`,
    state,
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      'set-cookie': `vira_state=${state}; HttpOnly; SameSite=Lax; Path=/slack; Max-Age=600${process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : ''}`,
    },
  });
}
