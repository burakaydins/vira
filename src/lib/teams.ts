import { createHash, randomBytes } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { actions, connections, githubUsers, jobs, mcpServers, members, personalAccounts, sessions, teams, threads, usage } from '../db/schema';
import { GEMINI_API } from './ai/gemini';
import { OPENAI_API, openaiPost, trusted } from './ai/openai';
import { monthSpend, sealedKey } from './ai/model';
import { open, seal } from './crypto';

export const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export type Admin = { teamId: string; userId: string };
export type Provider = 'anthropic' | 'gemini' | 'openai';
export type Settings = {
  provider?: Provider;
  /** Seçilen sağlayıcının anahtarı; boşsa kayıtlı olan kalır. */
  apiKey?: string;
  /** Yalnız uyumlu API için. */
  baseUrl?: string;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cacheReadUsdPerMTok: number;
  monthlyLimitUsd: number;
};

export type SettingsErrorCode = 'yetki' | 'sayi' | 'anahtar' | 'uye' | 'sonadmin' | 'appstore' | 'github' | 'jira' | 'trello' | 'trellopano' | 'izin' | 'secim' | 'gitlab' | 'mcp' | 'adres' | 'adresanahtar' | 'model';
export class SettingsError extends Error {
  constructor(readonly code: SettingsErrorCode) {
    super(code);
  }
}

const member = (teamId: string, userId: string) =>
  and(eq(members.teamId, teamId), eq(members.slackUserId, userId));

export async function isAdmin(teamId: string, userId: string): Promise<boolean> {
  const [m] = await db.select().from(members).where(member(teamId, userId));
  return !!m?.isAdmin;
}

async function requireAdmin(a: Admin) {
  if (!(await isAdmin(a.teamId, a.userId))) throw new SettingsError('yetki');
}

/** Bu kurulum başka bir Slack alanına bağlı. */
export class OtherWorkspaceError extends Error {}

export async function installTeam(t: { teamId: string; name: string; botToken: string; installer: string }) {
  const botToken = seal(t.botToken, `team:${t.teamId}:bot`);
  if (process.env.SLACK_TEAM_ID && t.teamId !== process.env.SLACK_TEAM_ID) throw new OtherWorkspaceError();
  await db.transaction(async (tx) => {
    // İki alan aynı anda kurulamasın.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('vira.install'))`);
    const [other] = await tx.select({ id: teams.id }).from(teams).where(ne(teams.id, t.teamId)).limit(1);
    if (other) throw new OtherWorkspaceError();
    await tx
      .insert(teams)
      .values({
        id: t.teamId,
        name: t.name,
        botToken,
        ...defaults('anthropic'),
        monthlyLimitUsd: 20,
      })
      .onConflictDoUpdate({ target: teams.id, set: { name: t.name, botToken } });
    const [admin] = await tx
      .select()
      .from(members)
      .where(and(eq(members.teamId, t.teamId), eq(members.isAdmin, true)))
      .limit(1);
    if (!admin)
      await tx
        .insert(members)
        .values({ teamId: t.teamId, slackUserId: t.installer, isAdmin: true })
        .onConflictDoUpdate({ target: [members.teamId, members.slackUserId], set: { isAdmin: true } });
  });
}

async function createSession(a: Admin, kind: 'link' | 'session'): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({
    hash: hash(token),
    teamId: a.teamId,
    slackUserId: a.userId,
    kind,
    expiresAt: kind === 'link' ? sql`now() + interval '15 minutes'` : sql`now() + interval '8 hours'`,
  });
  return token;
}
export const startSession = (a: Admin) => createSession(a, 'session');

/** Tek kullanımlık, 15 dakikalık giriş bağlantısı. */
export async function createLoginLink(teamId: string, userId: string): Promise<string> {
  return `${process.env.PUBLIC_URL}/giris?k=${await createSession({ teamId, userId }, 'link')}`;
}

/** Bağlantıyı harcamadan hangi ekibi açacağını söyler. */
export async function linkTeam(token: string): Promise<string | null> {
  const [row] = await db
    .select({ name: teams.name })
    .from(sessions)
    .innerJoin(teams, eq(teams.id, sessions.teamId))
    .where(and(eq(sessions.hash, hash(token)), eq(sessions.kind, 'link'), gt(sessions.expiresAt, sql`now()`)));
  return row?.name ?? null;
}

export async function consumeLink(token: string): Promise<string | null> {
  const [row] = await db
    .delete(sessions)
    .where(and(eq(sessions.hash, hash(token)), eq(sessions.kind, 'link'), gt(sessions.expiresAt, sql`now()`)))
    .returning();
  return row ? startSession({ teamId: row.teamId, userId: row.slackUserId }) : null;
}

export async function adminForToken(token: string): Promise<Admin | null> {
  const [s] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.hash, hash(token)), eq(sessions.kind, 'session'), gt(sessions.expiresAt, sql`now()`)));
  if (!s || !(await isAdmin(s.teamId, s.slackUserId))) return null;
  return { teamId: s.teamId, userId: s.slackUserId };
}

/** Sağlayıcının varsayılan modeli ve fiyatları ortam değişkenlerinden gelir; tanımlı değilse boş. */
function defaults(provider: Provider) {
  const prefix = { anthropic: 'DEFAULT', gemini: 'GEMINI', openai: 'OPENAI' }[provider];
  const env = (name: string) => process.env[`${prefix}_${name}`];
  return {
    model: env('MODEL')!,
    inputUsdPerMTok: Number(env('INPUT_USD_PER_MTOK')),
    outputUsdPerMTok: Number(env('OUTPUT_USD_PER_MTOK')),
    cacheReadUsdPerMTok: Number(env('CACHE_READ_USD_PER_MTOK')),
  };
}

async function checkKey(provider: Provider, apiKey: string, model: string, baseUrl?: string) {
  if (provider === 'openai') {
    // Her uyumlu sunucu model listesini vermez; küçük bir istekle denenir.
    const res = await openaiPost(baseUrl!, apiKey, { model, messages: [{ role: 'user', content: 'ping' }] });
    if (res.status >= 300) throw new Error(`model api ${res.status}`);
    return;
  }
  if (provider === 'gemini') {
    const res = await fetch(`${GEMINI_API}/models/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`gemini ${res.status}`);
    return;
  }
  const api = new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' });
  await api.models.retrieve(model);
}

function apiBase(value: string | undefined): string {
  const base = (value?.trim() || process.env.OPENAI_COMPATIBLE_BASE_URL || OPENAI_API).replace(/\/+$/, '');
  if (!trusted(base) && !/^https:\/\/[^\s@?#]+$/.test(base)) throw new SettingsError('adres');
  return base;
}

export async function saveSettings(admin: Admin, s: Settings, check = checkKey) {
  await requireAdmin(admin);
  const numbers = [s.inputUsdPerMTok, s.outputUsdPerMTok, s.cacheReadUsdPerMTok, s.monthlyLimitUsd];
  if (!s.model || numbers.some((n) => !Number.isFinite(n) || n < 0)) throw new SettingsError('sayi');

  const [team] = await db.select().from(teams).where(eq(teams.id, admin.teamId));
  const provider = s.provider ?? team.provider;
  const changed = provider !== team.provider;
  const { apiKey, provider: _, baseUrl: __, ...rest } = s;
  // Sağlayıcı değişti ama model alanı eskisiyle gönderildiyse yenisinin varsayılanları geçerlidir.
  let values = rest;
  if (changed && s.model === team.model) {
    const fresh = defaults(provider);
    if (!fresh.model) throw new SettingsError('model');
    values = { ...rest, ...fresh };
  }

  const base = provider === 'openai' ? apiBase(s.baseUrl) : undefined;
  const moved = !!base && base !== team.apiBaseUrl;
  const binding = `team:${admin.teamId}:${provider}`;
  const saved = { anthropic: team.anthropicKey, gemini: team.geminiKey, openai: team.openaiKey }[provider];
  // Kayıtlı anahtar, yazıldığı sunucudan başkasına gönderilmez.
  if (moved && saved && !apiKey) throw new SettingsError('adresanahtar');
  const key = apiKey || (saved ? open(saved, binding) : undefined);
  if (key && (apiKey || changed || moved || values.model !== team.model)) {
    await check(provider, key, values.model, ...(base ? [base] : [])).catch(() => {
      throw new SettingsError('anahtar');
    });
  }
  const column = ({ anthropic: 'anthropicKey', gemini: 'geminiKey', openai: 'openaiKey' } as const)[provider];
  await db
    .update(teams)
    .set({ ...values, provider, ...(base && { apiBaseUrl: base }), ...(apiKey && { [column]: seal(apiKey, binding) }) })
    .where(eq(teams.id, admin.teamId));
  // Bir sağlayıcının geçmişi ötekine verilemez.
  if (changed || moved) await db.update(threads).set({ fingerprint: '' }).where(eq(threads.teamId, admin.teamId));
}

export async function setMember(
  admin: Admin,
  userId: string,
  flags: { isAdmin: boolean; canReplyReviews: boolean },
) {
  await requireAdmin(admin);
  if (!/^[UW][A-Z0-9]+$/.test(userId)) throw new SettingsError('uye');
  await db.transaction(async (tx) => {
    // İki yönetici aynı anda birbirini çıkaramasın.
    const admins = await tx
      .select()
      .from(members)
      .where(and(eq(members.teamId, admin.teamId), eq(members.isAdmin, true)))
      .for('update');
    if (!flags.isAdmin && admins.every((m) => m.slackUserId === userId)) throw new SettingsError('sonadmin');
    await tx
      .insert(members)
      .values({ teamId: admin.teamId, slackUserId: userId, ...flags })
      .onConflictDoUpdate({ target: [members.teamId, members.slackUserId], set: flags });
  });
}

/** Ayar sayfasının verisi. Sır içermez. */
export async function settingsView(admin: Admin) {
  await requireAdmin(admin);
  const [t] = await db.select().from(teams).where(eq(teams.id, admin.teamId));
  return {
    name: t.name,
    provider: t.provider,
    hasKey: !!sealedKey(t),
    baseUrl: t.apiBaseUrl ?? '',
    model: t.model,
    inputUsdPerMTok: t.inputUsdPerMTok,
    outputUsdPerMTok: t.outputUsdPerMTok,
    cacheReadUsdPerMTok: t.cacheReadUsdPerMTok,
    monthlyLimitUsd: t.monthlyLimitUsd,
    spentUsd: await monthSpend(admin.teamId),
    members: await db
      .select()
      .from(members)
      .where(eq(members.teamId, admin.teamId))
      .orderBy(members.slackUserId),
    connections: await db
      .select({ kind: connections.kind, config: connections.config })
      .from(connections)
      .where(eq(connections.teamId, admin.teamId)),
    mcpServers: await db
      .select({ id: mcpServers.id, name: mcpServers.name, host: mcpServers.host, tools: mcpServers.tools })
      .from(mcpServers)
      .where(eq(mcpServers.teamId, admin.teamId))
      .orderBy(mcpServers.id),
  };
}

/** Bu ayın kullanımı ve son onaylı işler. */
export async function activityView(admin: Admin) {
  await requireAdmin(admin);
  const [month] = await db
    .select({ calls: sql<number>`count(*)::int`, costUsd: sql<number>`coalesce(sum(${usage.costUsd}), 0)::float` })
    .from(usage)
    .where(and(eq(usage.teamId, admin.teamId), sql`${usage.createdAt} >= date_trunc('month', now())`));
  const recent = await db
    .select({ tool: actions.tool, requester: actions.requester, status: actions.status, expiresAt: actions.expiresAt })
    .from(actions)
    .where(eq(actions.teamId, admin.teamId))
    .orderBy(desc(actions.expiresAt))
    .limit(20);
  // Onay süresi 24 saat: istek zamanı bundan bulunur.
  return {
    month,
    actions: recent.map(({ expiresAt, ...a }) => ({ ...a, at: new Date(expiresAt.getTime() - 86_400_000) })),
  };
}

/** Ekibin verisinin dökümü. Anahtarlar ve kişilerin özel mesajları (D… konuları) girmez. */
export async function exportData(admin: Admin) {
  await requireAdmin(admin);
  const id = admin.teamId;
  const [team] = await db
    .select({ id: teams.id, name: teams.name, provider: teams.provider, model: teams.model, monthlyLimitUsd: teams.monthlyLimitUsd })
    .from(teams)
    .where(eq(teams.id, id));
  return {
    team,
    members: await db.select().from(members).where(eq(members.teamId, id)),
    conversations: (await db.select({ threadKey: threads.threadKey, messages: threads.messages, notes: threads.notes }).from(threads).where(eq(threads.teamId, id)))
      .filter((t) => !t.threadKey.startsWith('D')),
    actions: (await db.select().from(actions).where(eq(actions.teamId, id))).map((a) =>
      a.threadKey.startsWith('D') ? { ...a, input: null, preview: null, result: null } : a,
    ),
    usage: await db.select().from(usage).where(eq(usage.teamId, id)),
    connections: await db.select({ kind: connections.kind, config: connections.config }).from(connections).where(eq(connections.teamId, id)),
    mcpServers: await db.select({ name: mcpServers.name, host: mcpServers.host, tools: mcpServers.tools }).from(mcpServers).where(eq(mcpServers.teamId, id)),
  };
}

/** Ekibin her şeyini siler (yönetici isteği ya da Slack'ten kaldırma). */
export async function purgeTeam(teamId: string): Promise<void> {
  await db.transaction(async (tx) => {
    for (const t of [members, jobs, threads, actions, usage, sessions, connections, githubUsers, mcpServers, personalAccounts])
      await tx.delete(t).where(eq(t.teamId, teamId));
    await tx.delete(teams).where(eq(teams.id, teamId));
  });
}

export async function deleteTeam(admin: Admin): Promise<void> {
  await requireAdmin(admin);
  await purgeTeam(admin.teamId);
}

export async function disconnect(admin: Admin, kind: (typeof connections.$inferSelect)['kind']) {
  await requireAdmin(admin);
  await db.delete(connections).where(and(eq(connections.teamId, admin.teamId), eq(connections.kind, kind)));
}
