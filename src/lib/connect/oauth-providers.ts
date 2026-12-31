import { jsonRequest } from '../tools/http';
import { tokensFrom, type Tokens } from './oauth-flow';

/** Kurucunun bir kez açtığı uygulama kaydıyla çalışan hizmetler. */
export const PROVIDERS = {
  gitlab: {
    name: 'GitLab',
    env: ['GITLAB_CLIENT_ID', 'GITLAB_CLIENT_SECRET'],
    authorize: 'https://gitlab.com/oauth/authorize',
    token: 'https://gitlab.com/oauth/token',
    params: { response_type: 'code', scope: 'api' },
  },
  jira: {
    name: 'Jira',
    env: ['JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET'],
    authorize: 'https://auth.atlassian.com/authorize',
    token: 'https://auth.atlassian.com/oauth/token',
    params: { response_type: 'code', scope: 'read:jira-work write:jira-work offline_access', audience: 'api.atlassian.com', prompt: 'consent' },
  },
  raindrop: {
    name: 'Raindrop',
    env: ['RAINDROP_CLIENT_ID', 'RAINDROP_CLIENT_SECRET'],
    authorize: 'https://raindrop.io/oauth/authorize',
    token: 'https://api.raindrop.io/v1/oauth/access_token',
    params: {},
  },
} as const;

export type OAuthName = keyof typeof PROVIDERS;

export const configured = (p: OAuthName | 'trello') =>
  p === 'trello' ? !!process.env.TRELLO_API_KEY : PROVIDERS[p].env.every((k) => !!process.env[k]);

const client = (p: OAuthName) => {
  const [id, secret] = PROVIDERS[p].env.map((k) => process.env[k] ?? '');
  return { client_id: id, client_secret: secret };
};

export function authorizeUrl(p: OAuthName, redirect: string, state: string): string {
  const url = new URL(PROVIDERS[p].authorize);
  url.search = new URLSearchParams({ client_id: client(p).client_id, redirect_uri: redirect, state, ...PROVIDERS[p].params }).toString();
  return url.toString();
}

async function tokenRequest(p: OAuthName, body: Record<string, string>, previous?: Tokens): Promise<Tokens> {
  return tokensFrom(await jsonRequest(PROVIDERS[p].name, PROVIDERS[p].token, {}, 'POST', { ...client(p), ...body }), previous);
}

export const exchangeCode = (p: OAuthName, code: string, redirect: string) =>
  tokenRequest(p, { grant_type: 'authorization_code', code, redirect_uri: redirect });

export const refreshTokens = (p: OAuthName, t: Tokens, redirect: string) =>
  tokenRequest(p, { grant_type: 'refresh_token', refresh_token: t.refresh ?? '', redirect_uri: redirect }, t);
