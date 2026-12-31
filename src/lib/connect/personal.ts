import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { personalAccounts, sessions } from '../../db/schema';
import { open, seal } from '../crypto';
import { ToolError } from '../agent/tool';
import { jsonRequest } from '../tools/http';
import { redirectUri, stale, type Tokens } from './oauth-flow';
import { refreshTokens } from './oauth-providers';

/**
 * Kişisel okuma hesapları. Bağlantıyı açan ile Slack'teki kişinin aynı olduğu, sayfada gösterilen
 * kodun Slack'ten yazılmasıyla kanıtlanır.
 */
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export type Personal = { feedbin?: { email: string; password: string }; raindrop?: string | Tokens };

export const feedbin = (f: { email: string; password: string }) => (path: string) =>
  jsonRequest('Feedbin', `https://api.feedbin.com/v2${path}`, {
    authorization: `Basic ${Buffer.from(`${f.email}:${f.password}`).toString('base64')}`,
  });
export const raindrop = (token: string) => (path: string, method?: string, body?: unknown) =>
  jsonRequest('Raindrop', `https://api.raindrop.io/rest/v1${path}`, { authorization: `Bearer ${token}` }, method, body);

export async function personalLinkUrl(teamId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    hash: hash(token), teamId, slackUserId: userId, kind: 'personal', expiresAt: sql`now() + interval '15 minutes'`,
  });
  return `${process.env.PUBLIC_URL}/baglan?k=${token}`;
}

const link = (token: string) =>
  and(eq(sessions.hash, hash(token)), eq(sessions.kind, 'personal'), gt(sessions.expiresAt, sql`now()`));

export async function personalLinkValid(token: string): Promise<boolean> {
  return (await db.select().from(sessions).where(link(token))).length > 0;
}

/** Bilgileri hizmette dener; tutarsa onay bekleyen kayıt açar ve Slack'e yazılacak kodu döner. */
export async function savePersonal(
  token: string,
  f: { feedbinEmail: string; feedbinPassword: string; raindropToken: string },
): Promise<string | null> {
  const [s] = await db.select().from(sessions).where(link(token));
  if (!s) return null;
  const secret: Personal = {};
  try {
    if (f.feedbinEmail && f.feedbinPassword) {
      secret.feedbin = { email: f.feedbinEmail.trim(), password: f.feedbinPassword };
      await feedbin(secret.feedbin)('/authentication.json');
    }
    if (f.raindropToken.trim()) {
      secret.raindrop = f.raindropToken.trim();
      await raindrop(secret.raindrop)('/user');
    }
  } catch {
    return null;
  }
  if (!secret.feedbin && !secret.raindrop) return null;
  return pendPersonal(token, secret);
}

/** Bağlantı anahtarını tüketir, onay bekleyen kaydı açar ve Slack'e yazılacak kodu döner. */
export async function pendPersonal(token: string, secret: Personal): Promise<string | null> {
  const [s] = await db.delete(sessions).where(link(token)).returning();
  if (!s) return null;
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const row = {
    secret: seal(JSON.stringify(secret), `team:${s.teamId}:personal:${s.slackUserId}`),
    verified: false,
    codeHash: hash(code),
    attempts: 0,
    expiresAt: sql`now() + interval '10 minutes'`,
  };
  await db
    .insert(personalAccounts)
    .values({ teamId: s.teamId, slackUserId: s.slackUserId, ...row })
    .onConflictDoUpdate({ target: [personalAccounts.teamId, personalAccounts.slackUserId], set: row });
  return code;
}

const mine = (teamId: string, userId: string) =>
  and(eq(personalAccounts.teamId, teamId), eq(personalAccounts.slackUserId, userId));

export async function confirmPersonal(teamId: string, userId: string, code: string): Promise<boolean> {
  const [row] = await db
    .update(personalAccounts)
    .set({ attempts: sql`${personalAccounts.attempts} + 1` })
    .where(and(mine(teamId, userId), eq(personalAccounts.verified, false), gt(personalAccounts.expiresAt, sql`now()`), lt(personalAccounts.attempts, 5)))
    .returning();
  if (!row || row.codeHash !== hash(code.trim())) return false;
  await db.update(personalAccounts).set({ verified: true, codeHash: null }).where(mine(teamId, userId));
  return true;
}

export async function personalOf(teamId: string, userId: string): Promise<Personal | null> {
  const [row] = await db.select().from(personalAccounts).where(and(mine(teamId, userId), eq(personalAccounts.verified, true)));
  return row ? (JSON.parse(open(row.secret, `team:${teamId}:personal:${userId}`)) as Personal) : null;
}

export async function forgetPersonal(teamId: string, userId: string): Promise<void> {
  await db.delete(personalAccounts).where(mine(teamId, userId));
}

/** Raindrop erişim anahtarı; OAuth ile bağlanmışsa süresi dolunca yeniler. */
export async function raindropAccess(teamId: string, userId: string, personal: Personal): Promise<string> {
  const value = personal.raindrop!;
  if (typeof value === 'string') return value;
  if (!stale(value)) return value.access;
  const next = await refreshTokens('raindrop', value, redirectUri('/baglan/raindrop/geri')).catch(() => {
    throw new ToolError('Raindrop bağlantısının süresi dolmuş; “okuma bağla” ile yeniden bağla.');
  });
  await db
    .update(personalAccounts)
    .set({ secret: seal(JSON.stringify({ ...personal, raindrop: next }), `team:${teamId}:personal:${userId}`) })
    .where(mine(teamId, userId));
  return next.access;
}
