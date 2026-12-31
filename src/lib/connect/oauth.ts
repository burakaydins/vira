import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { SettingsError, isAdmin, type Admin } from '../teams';
import { gitlabApi } from '../tools/gitlab';
import { jsonRequest } from '../tools/http';
import { trelloApi } from '../tools/trello';
import { newFlow, readFlow, redirectUri } from './oauth-flow';
import { authorizeUrl, configured, exchangeCode } from './oauth-providers';
import { loadConnection, saveConnection } from './store';

export type TeamProvider = 'trello' | 'gitlab' | 'jira';
export type Resource = { id: string; name: string };

async function requireAdmin(a: Admin) {
  if (!(await isAdmin(a.teamId, a.userId))) throw new SettingsError('yetki');
}

export async function startTeamOAuth(admin: Admin, provider: TeamProvider): Promise<{ url: string; cookie: string }> {
  await requireAdmin(admin);
  if (!configured(provider)) throw new SettingsError('izin');
  const { state, cookie } = newFlow(provider, { teamId: admin.teamId, userId: admin.userId });
  const redirect = redirectUri(`/baglanti/${provider}/geri`);
  if (provider !== 'trello') return { url: authorizeUrl(provider, redirect, state), cookie };
  const url = new URL('https://trello.com/1/authorize');
  url.search = new URLSearchParams({
    key: process.env.TRELLO_API_KEY!,
    name: 'Vira',
    scope: 'read,write',
    expiration: 'never',
    response_type: 'token',
    callback_method: 'fragment',
    return_url: `${redirect}?state=${state}`,
  }).toString();
  return { url: url.toString(), cookie };
}

/** `code`: OAuth kodu; Trello'da doğrudan kullanıcı anahtarı. */
export async function finishTeamOAuth(admin: Admin, cookie: string | undefined, state: string, code: string): Promise<void> {
  const flow = readFlow(cookie, state);
  if (flow.teamId !== admin.teamId || flow.userId !== admin.userId || !code) throw new SettingsError('izin');
  await requireAdmin(admin);
  const provider = flow.provider as TeamProvider;
  // İzin yenilenirken, yeni listede hâlâ bulunan eski seçimler korunur.
  const previous = (await loadConnection<unknown, Record<string, any>>(admin.teamId, provider))?.config[FIELD[provider]] ?? [];
  const before = new Set(previous.map((c: string | Resource) => (typeof c === 'string' ? c : c.id)));
  const save = (secret: unknown, available: Resource[], extra: Record<string, unknown> = {}) => {
    const kept = available.filter((r) => before.has(r.id));
    const value = provider === 'trello' ? kept : kept.map((r) => r.id);
    return saveConnection(admin.teamId, provider, secret, { ...extra, available, [FIELD[provider]]: value });
  };

  try {
    if (provider === 'trello') {
      const secret = { key: process.env.TRELLO_API_KEY!, token: code };
      const boards: Resource[] = await trelloApi(secret)('/members/me/boards?fields=name&filter=open');
      await save(secret, boards.map(({ id, name }) => ({ id, name })));
      return;
    }
    const tokens = await exchangeCode(provider, code, redirectUri(`/baglanti/${provider}/geri`));
    if (provider === 'gitlab') {
      const found = await gitlabApi(async () => tokens.access)('/projects?membership=true&simple=true&per_page=100&order_by=last_activity_at');
      await save(tokens, found.map((p: any) => ({ id: p.path_with_namespace, name: p.path_with_namespace })));
      return;
    }
    const authorization = { authorization: `Bearer ${tokens.access}` };
    const sites = await jsonRequest('Jira', 'https://api.atlassian.com/oauth/token/accessible-resources', authorization);
    const site = sites.find((s: any) => s.scopes?.some((x: string) => x.includes('jira')));
    if (!site) throw new SettingsError('izin');
    const projects = await jsonRequest('Jira', `https://api.atlassian.com/ex/jira/${site.id}/rest/api/3/project/search?maxResults=100`, authorization);
    await save(tokens, projects.values.map((p: any) => ({ id: p.key, name: `${p.key} · ${p.name}` })), { cloudId: site.id, site: site.url });
  } catch (e) {
    throw e instanceof SettingsError ? e : new SettingsError('izin');
  }
}

/** Hizmete göre seçimin saklandığı alan. */
const FIELD = { trello: 'boards', gitlab: 'projects', jira: 'projects' } as const;

/** Vira yalnız burada işaretlenenlere dokunur. */
export async function chooseResources(admin: Admin, provider: TeamProvider, ids: string[]): Promise<void> {
  await requireAdmin(admin);
  const conn = await loadConnection<unknown, { available?: Resource[] }>(admin.teamId, provider);
  const available = conn?.config.available ?? [];
  const chosen = ids.map((id) => available.find((r) => r.id === id));
  if (!conn || !chosen.length || chosen.some((c) => !c)) throw new SettingsError('secim');
  const value = provider === 'trello' ? (chosen as Resource[]) : (chosen as Resource[]).map((r) => r.id);
  // Yalnız ayar yazılır: anahtar bu sırada yenilenmiş olabilir.
  await db
    .update(connections)
    .set({ config: { ...conn.config, [FIELD[provider]]: value } })
    .where(and(eq(connections.teamId, admin.teamId), eq(connections.kind, provider)));
}
