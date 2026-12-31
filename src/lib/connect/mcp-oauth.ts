import { createHash, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { mcpServers } from '../../db/schema';
import { ToolError } from '../agent/tool';
import { McpRejected, mcpConnect } from '../net/mcp-client';
import { safeRequest } from '../net/safe-request';
import { SettingsError, isAdmin, type Admin } from '../teams';
import { addMcpServer, openMcp, sealMcp, type McpOAuth } from './mcp';
import { newFlow, readFlow, redirectUri, stale, tokensFrom } from './oauth-flow';

/** MCP sunucularının yetkilendirme akışı: keşif, uygulamayı kendiliğinden kaydetme, PKCE. */
const REDIRECT = '/baglanti/mcp/geri';

async function getJson(url: string): Promise<any> {
  const res = await safeRequest(url, { method: 'GET', headers: { accept: 'application/json' } });
  if (res.status !== 200) return null;
  try {
    return JSON.parse(res.text);
  } catch {
    return null;
  }
}

const https = (value: unknown): string => {
  const url = new URL(String(value));
  if (url.protocol !== 'https:') throw new SettingsError('mcp');
  return url.toString();
};

async function discover(mcpUrl: string, challenge: string) {
  const mcp = new URL(mcpUrl);
  const hinted = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
  const resource =
    (await getJson(hinted ?? `${mcp.origin}/.well-known/oauth-protected-resource${mcp.pathname}`)) ?? {};
  const issuer = new URL(resource.authorization_servers?.[0] ?? mcp.origin);
  const path = issuer.pathname.replace(/\/$/, '');
  const meta =
    (await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${path}`)) ??
    (await getJson(`${issuer.origin}${path}/.well-known/openid-configuration`));
  if (!meta?.registration_endpoint) throw new SettingsError('mcp');
  return {
    authorize: https(meta.authorization_endpoint),
    token: https(meta.token_endpoint),
    register: https(meta.registration_endpoint),
    scope: /scope="([^"]+)"/.exec(challenge)?.[1] ?? resource.scopes_supported?.join(' ') ?? '',
  };
}

async function register(endpoint: string): Promise<{ client_id: string; client_secret?: string }> {
  const res = await safeRequest(endpoint, {
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Vira',
      redirect_uris: [redirectUri(REDIRECT)],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (res.status !== 200 && res.status !== 201) throw new SettingsError('mcp');
  return JSON.parse(res.text);
}

async function tokenRequest(endpoint: string, form: Record<string, string>): Promise<any> {
  const res = await safeRequest(endpoint, {
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  });
  if (res.status !== 200) throw new Error(`token ${res.status}`);
  return JSON.parse(res.text);
}

/** Sunucu anahtarsız ya da verilen anahtarla çalışıyorsa hemen ekler; izin istiyorsa izin sayfasını döner. */
export async function startMcp(
  admin: Admin,
  f: { name: string; url: string; token: string },
): Promise<{ done: true } | { url: string; cookie: string }> {
  if (!(await isAdmin(admin.teamId, admin.userId))) throw new SettingsError('yetki');
  const name = f.name.trim().slice(0, 40);
  const url = f.url.trim();
  if (!name) throw new SettingsError('mcp');
  let challenge: string;
  try {
    if (f.token.trim()) throw new McpRejected('');
    await mcpConnect(url, '');
    await addMcpServer(admin, f);
    return { done: true };
  } catch (e) {
    if (e instanceof SettingsError) throw e;
    if (f.token.trim()) {
      await addMcpServer(admin, f);
      return { done: true };
    }
    if (!(e instanceof McpRejected) || e.status !== 401) throw new SettingsError('mcp');
    challenge = e.challenge;
  }
  try {
    const found = await discover(url, challenge);
    const client = await register(found.register);
    const verifier = randomBytes(48).toString('base64url');
    const { state, cookie } = newFlow('mcp', {
      teamId: admin.teamId,
      userId: admin.userId,
      name,
      url,
      verifier,
      tokenEndpoint: found.token,
      clientId: client.client_id,
      clientSecret: client.client_secret ?? '',
    });
    const authorize = new URL(found.authorize);
    for (const [k, v] of Object.entries({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri(REDIRECT),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: url,
      ...(found.scope ? { scope: found.scope } : {}),
    }))
      authorize.searchParams.set(k, v);
    return { url: authorize.toString(), cookie };
  } catch (e) {
    throw e instanceof SettingsError ? e : new SettingsError('mcp');
  }
}

export async function finishMcp(admin: Admin, cookie: string | undefined, state: string, code: string): Promise<void> {
  const flow = readFlow(cookie, state);
  if (flow.provider !== 'mcp' || flow.teamId !== admin.teamId || flow.userId !== admin.userId || !code)
    throw new SettingsError('izin');
  const client = { clientId: flow.clientId, clientSecret: flow.clientSecret || undefined };
  let oauth: McpOAuth;
  try {
    const answer = await tokenRequest(flow.tokenEndpoint, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(REDIRECT),
      client_id: flow.clientId,
      code_verifier: flow.verifier,
      resource: flow.url,
      ...(flow.clientSecret ? { client_secret: flow.clientSecret } : {}),
    });
    oauth = { ...tokensFrom(answer), ...client, tokenEndpoint: flow.tokenEndpoint };
  } catch {
    throw new SettingsError('izin');
  }
  await addMcpServer(admin, { name: flow.name, url: flow.url, token: oauth.access }, oauth);
}

/** Araç çağrısından önce: süresi dolan anahtarı satırı kilitleyerek yeniler. */
export async function mcpAccess(teamId: string, serverId: number): Promise<{ url: string; token: string }> {
  const mine = and(eq(mcpServers.teamId, teamId), eq(mcpServers.id, serverId));
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(mcpServers).where(mine).for('update');
    if (!row) throw new ToolError('Bağlantı kaldırılmış.');
    const secret = openMcp(teamId, row);
    const oauth = secret.oauth;
    if (!oauth || !stale(oauth)) return secret;
    try {
      const answer = await tokenRequest(oauth.tokenEndpoint, {
        grant_type: 'refresh_token',
        refresh_token: oauth.refresh ?? '',
        client_id: oauth.clientId,
        resource: secret.url,
        ...(oauth.clientSecret ? { client_secret: oauth.clientSecret } : {}),
      });
      const next = { ...secret, oauth: { ...oauth, ...tokensFrom(answer, oauth) } };
      next.token = next.oauth.access;
      await tx.update(mcpServers).set({ secret: sealMcp(teamId, next) }).where(mine);
      return next;
    } catch {
      throw new ToolError('Dış bağlantının süresi dolmuş; ayar sayfasından yeniden bağla.');
    }
  });
}
