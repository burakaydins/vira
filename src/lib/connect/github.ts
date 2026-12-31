import { createPrivateKey } from 'node:crypto';
import { SignJWT } from 'jose';
import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { ToolError } from '../agent/tool';
import { seal } from '../crypto';
import { githubApp } from './github-app';
import { SettingsError, isAdmin, type Admin } from '../teams';

const API = 'https://api.github.com';

export class GithubError extends ToolError {
  constructor(readonly status: number) {
    super(`GitHub isteği reddetti (${status}).`);
  }
}

async function send(url: string, token: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'vira',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  // 4xx: GitHub işi yapmadı. 5xx ve ağ hatasında sonuç belli değil.
  if (res.status >= 400 && res.status < 500) throw new GithubError(res.status);
  if (!res.ok) throw new Error(`github ${res.status}`);
  return res.json();
}

async function appToken(installationId: number): Promise<string> {
  const app = await githubApp();
  if (!app) throw new ToolError('GitHub uygulaması kurulu değil.');
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(app.id)
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540)
    .sign(createPrivateKey(app.privateKey));
  return (await send(`${API}/app/installations/${installationId}/access_tokens`, jwt, {})).token;
}

/** Ekibin kurulumuna ait, yalnız seçilen depoları gören istemci. */
export async function githubClient(installationId: number) {
  const token = await appToken(installationId);
  return {
    get: (path: string) => send(API + path, token),
    post: (path: string, body: unknown) => send(API + path, token, body),
    put: (path: string, body: unknown) => send(API + path, token, body, 'PUT'),
    patch: (path: string, body: unknown) => send(API + path, token, body, 'PATCH'),
  };
}

/** Depoyu görebilmek yetmez: hesabın sahibi ya da kurum yöneticisi olmalı. */
async function owns(userToken: string, account: { login: string; type: string }): Promise<boolean> {
  try {
    if (account.type === 'Organization') {
      const m = await send(`${API}/user/memberships/orgs/${encodeURIComponent(account.login)}`, userToken);
      return m.state === 'active' && m.role === 'admin';
    }
    const me = await send(`${API}/user`, userToken);
    return me.login.toLowerCase() === account.login.toLowerCase();
  } catch (e) {
    if (e instanceof ToolError) return false;
    throw e;
  }
}

/** Kurulum dönüşü: kimliğin gerçekten bu kullanıcıya ait olduğunu GitHub'a sorar. */
export async function connectGithub(admin: Admin, code: string, installationId: number): Promise<boolean> {
  if (!(await isAdmin(admin.teamId, admin.userId))) throw new SettingsError('yetki');
  const app = await githubApp();
  if (!app) return false;
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const { access_token } = await res.json();
  if (!access_token) return false;
  const { installations } = await send(`${API}/user/installations?per_page=100`, access_token);
  const found = installations.find((i: { id: number }) => i.id === installationId);
  if (!found || !(await owns(access_token, found.account))) return false;

  const [taken] = await db
    .select()
    .from(connections)
    .where(
      and(
        eq(connections.kind, 'github'),
        ne(connections.teamId, admin.teamId),
        sql`${connections.config}->>'installationId' = ${String(installationId)}`,
      ),
    );
  if (taken) return false;

  const row = {
    teamId: admin.teamId,
    kind: 'github' as const,
    secret: seal(String(installationId), `team:${admin.teamId}:github`),
    config: { installationId, account: found.account?.login ?? '' },
  };
  await db
    .insert(connections)
    .values(row)
    .onConflictDoUpdate({ target: [connections.teamId, connections.kind], set: row });
  return true;
}
