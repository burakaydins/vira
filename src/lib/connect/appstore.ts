import { SignJWT, importPKCS8 } from 'jose';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { ToolError } from '../agent/tool';
import { seal } from '../crypto';
import { SettingsError, isAdmin, type Admin } from '../teams';

export type AscKey = { issuerId: string; keyId: string; p8: string };

export async function ascToken(keyId: string, issuerId: string, p8: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId, typ: 'JWT' })
    .setIssuer(issuerId)
    .setAudience('appstoreconnect-v1')
    .setIssuedAt(now)
    .setExpirationTime(now + 900)
    .sign(await importPKCS8(p8, 'ES256'));
}

export async function ascRequest(key: AscKey, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${await ascToken(key.keyId, key.issuerId, key.p8)}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401) throw new ToolError('App Store Connect anahtarı geçersiz.');
  if (res.status === 403) throw new ToolError('App Store Connect anahtarının yetkisi buna yetmiyor.');
  // 4xx: Apple işi yapmadı. 5xx ve ağ hatasında sonuç belli değil.
  if (res.status >= 400 && res.status < 500) throw new ToolError(`Apple isteği reddetti (${res.status}).`);
  if (!res.ok) throw new Error(`apple ${res.status}`);
  return res.json();
}

export async function saveAppStore(admin: Admin, key: AscKey): Promise<void> {
  if (!(await isAdmin(admin.teamId, admin.userId))) throw new SettingsError('yetki');
  if (!key.issuerId || !key.keyId || !key.p8) throw new SettingsError('appstore');
  await ascRequest(key, '/v1/apps?limit=1').catch(() => {
    throw new SettingsError('appstore');
  });
  const row = {
    teamId: admin.teamId,
    kind: 'appstore' as const,
    secret: seal(key.p8, `team:${admin.teamId}:appstore`),
    config: { issuerId: key.issuerId, keyId: key.keyId },
  };
  await db
    .insert(connections)
    .values(row)
    .onConflictDoUpdate({ target: [connections.teamId, connections.kind], set: row });
}
