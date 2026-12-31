import { randomBytes } from 'node:crypto';
import { db } from '../../db/client';
import { githubAppConfig } from '../../db/schema';
import { open, seal } from '../crypto';
import { SettingsError, isAdmin, type Admin } from '../teams';

export interface GithubApp {
  id: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
}

/** .env eksiksizse o; değilse ayar sayfasından kurulan uygulama. */
export async function githubApp(): Promise<GithubApp | null> {
  const e = process.env;
  if (e.GITHUB_APP_ID && e.GITHUB_APP_SLUG && e.GITHUB_CLIENT_ID && e.GITHUB_CLIENT_SECRET && e.GITHUB_APP_PRIVATE_KEY) {
    return {
      id: e.GITHUB_APP_ID,
      slug: e.GITHUB_APP_SLUG,
      clientId: e.GITHUB_CLIENT_ID,
      clientSecret: e.GITHUB_CLIENT_SECRET,
      privateKey: e.GITHUB_APP_PRIVATE_KEY.replaceAll('\\n', '\n'),
    };
  }
  const [row] = await db.select().from(githubAppConfig);
  if (!row) return null;
  return {
    id: row.appId,
    slug: row.slug,
    clientId: row.clientId,
    clientSecret: open(row.clientSecret, 'github-app:secret'),
    privateKey: open(row.privateKey, 'github-app:key'),
  };
}

/** GitHub'ın "manifest" akışı: uygulama bu tarifle oluşturulur, anahtarlar doğrudan sunucuya gelir. */
export function appManifest(publicUrl: string) {
  return {
    name: `vira-${randomBytes(3).toString('hex')}`, // GitHub'da benzersiz olmalı; formda değiştirilebilir
    url: publicUrl,
    redirect_url: `${publicUrl}/github/setup/callback`,
    callback_urls: [`${publicUrl}/github/callback`],
    public: false,
    request_oauth_on_install: true,
    default_permissions: {
      contents: 'write', pull_requests: 'write', checks: 'read', issues: 'write', metadata: 'read', members: 'read',
    },
  };
}

export async function registerGithubApp(admin: Admin, code: string): Promise<void> {
  if (!(await isAdmin(admin.teamId, admin.userId))) throw new SettingsError('yetki');
  if (await githubApp()) throw new SettingsError('github');
  const res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: 'POST',
    headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'vira' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new SettingsError('github');
  const app = await res.json();
  await db.insert(githubAppConfig).values({
    appId: String(app.id),
    slug: app.slug,
    clientId: app.client_id,
    clientSecret: seal(app.client_secret, 'github-app:secret'),
    privateKey: seal(app.pem, 'github-app:key'),
  });
}
