import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { githubUsers, sessions } from '../../db/schema';
import { githubApp } from './github-app';

/**
 * Kişinin GitHub hesabını Slack kimliğine bağlar. Tarayıcıda yetki veren kişi ile Slack'teki kişinin aynı
 * olduğu, tarayıcıda gösterilen kodun Slack'ten yazılmasıyla kanıtlanır: başkasına gönderilen bağlantı işe yaramaz.
 */
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export type Who = { teamId: string; userId: string };

export async function githubLinkUrl(teamId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    hash: hash(token), teamId, slackUserId: userId, kind: 'ghlink', expiresAt: sql`now() + interval '15 minutes'`,
  });
  return `${process.env.PUBLIC_URL}/github/me?k=${token}`;
}

export async function githubLinkOwner(token: string): Promise<Who | null> {
  const [s] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.hash, hash(token)), eq(sessions.kind, 'ghlink'), gt(sessions.expiresAt, sql`now()`)));
  return s ? { teamId: s.teamId, userId: s.slackUserId } : null;
}

export async function pendingGithubUser(who: Who, login: string): Promise<string> {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const row = { login, verified: false, codeHash: hash(code), attempts: 0, expiresAt: sql`now() + interval '10 minutes'` };
  await db
    .insert(githubUsers)
    .values({ teamId: who.teamId, slackUserId: who.userId, ...row })
    .onConflictDoUpdate({ target: [githubUsers.teamId, githubUsers.slackUserId], set: row });
  return code;
}

/** Yetki kodunu kimliğe çevirip onay bekleyen kayıt açar; Slack'e yazılacak kodu döner. */
export async function exchangeGithubUser(linkToken: string, oauthCode: string) {
  const who = await githubLinkOwner(linkToken);
  const app = await githubApp();
  if (!who || !app) return null;
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, code: oauthCode }),
    signal: AbortSignal.timeout(20_000),
  });
  const { access_token } = await res.json();
  if (!access_token) return null;
  const me = await fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'vira' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!me.ok) return null;
  const { login } = await me.json();
  await db.delete(sessions).where(eq(sessions.hash, hash(linkToken)));
  return { login: String(login), code: await pendingGithubUser(who, String(login)) };
}

const mine = (teamId: string, userId: string) =>
  and(eq(githubUsers.teamId, teamId), eq(githubUsers.slackUserId, userId));

export async function confirmGithubUser(teamId: string, userId: string, code: string): Promise<string | null> {
  const [row] = await db
    .update(githubUsers)
    .set({ attempts: sql`${githubUsers.attempts} + 1` })
    .where(and(mine(teamId, userId), eq(githubUsers.verified, false), gt(githubUsers.expiresAt, sql`now()`), lt(githubUsers.attempts, 5)))
    .returning();
  if (!row || row.codeHash !== hash(code.trim())) return null;
  await db.update(githubUsers).set({ verified: true, codeHash: null }).where(mine(teamId, userId));
  return row.login;
}

export async function githubLogin(teamId: string, userId: string): Promise<string | null> {
  const [row] = await db.select().from(githubUsers).where(and(mine(teamId, userId), eq(githubUsers.verified, true)));
  return row?.login ?? null;
}
