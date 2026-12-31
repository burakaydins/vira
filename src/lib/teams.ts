import { createHash, randomBytes } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { connections, members, sessions, teams } from '../db/schema';
import { monthSpend } from './ai/model';
import { open, seal } from './crypto';

export const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export type Admin = { teamId: string; userId: string };
export type Settings = {
  anthropicKey?: string;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cacheReadUsdPerMTok: number;
  monthlyLimitUsd: number;
};

export type SettingsErrorCode = 'yetki' | 'sayi' | 'anahtar' | 'uye' | 'sonadmin' | 'appstore';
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

export async function installTeam(t: { teamId: string; name: string; botToken: string; installer: string }) {
  const botToken = seal(t.botToken, `team:${t.teamId}:bot`);
  await db.transaction(async (tx) => {
    await tx
      .insert(teams)
      .values({
        id: t.teamId,
        name: t.name,
        botToken,
        model: process.env.DEFAULT_MODEL!,
        inputUsdPerMTok: Number(process.env.DEFAULT_INPUT_USD_PER_MTOK),
        outputUsdPerMTok: Number(process.env.DEFAULT_OUTPUT_USD_PER_MTOK),
        cacheReadUsdPerMTok: Number(process.env.DEFAULT_CACHE_READ_USD_PER_MTOK),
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

async function checkKey(apiKey: string, model: string) {
  const api = new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' });
  await api.models.retrieve(model);
}

export async function saveSettings(admin: Admin, s: Settings, check = checkKey) {
  await requireAdmin(admin);
  const numbers = [s.inputUsdPerMTok, s.outputUsdPerMTok, s.cacheReadUsdPerMTok, s.monthlyLimitUsd];
  if (!s.model || numbers.some((n) => !Number.isFinite(n) || n < 0)) throw new SettingsError('sayi');

  const binding = `team:${admin.teamId}:anthropic`;
  const [team] = await db.select().from(teams).where(eq(teams.id, admin.teamId));
  const key = s.anthropicKey || (team.anthropicKey ? open(team.anthropicKey, binding) : undefined);
  if (key && (s.anthropicKey || s.model !== team.model)) {
    await check(key, s.model).catch(() => {
      throw new SettingsError('anahtar');
    });
  }
  const { anthropicKey, ...rest } = s;
  await db
    .update(teams)
    .set({ ...rest, ...(anthropicKey ? { anthropicKey: seal(anthropicKey, binding) } : {}) })
    .where(eq(teams.id, admin.teamId));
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
    hasKey: !!t.anthropicKey,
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
  };
}

export async function disconnect(admin: Admin, kind: 'github' | 'appstore') {
  await requireAdmin(admin);
  await db.delete(connections).where(and(eq(connections.teamId, admin.teamId), eq(connections.kind, kind)));
}
