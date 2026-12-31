import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { members, sessions } from '../db/schema';

export const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function isAdmin(teamId: string, userId: string): Promise<boolean> {
  const [m] = await db
    .select()
    .from(members)
    .where(and(eq(members.teamId, teamId), eq(members.slackUserId, userId)));
  return !!m?.isAdmin;
}

/** Tek kullanımlık, 15 dakikalık giriş bağlantısı. */
export async function createLoginLink(teamId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    hash: hash(token),
    teamId,
    slackUserId: userId,
    kind: 'link',
    expiresAt: sql`now() + interval '15 minutes'`,
  });
  return `${process.env.PUBLIC_URL}/giris?k=${token}`;
}
