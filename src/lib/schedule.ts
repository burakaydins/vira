import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { jobs } from '../db/schema';

export type Reminder = {
  userId: string;
  channel: string;
  threadTs?: string;
  text: string;
  at: number;
  daily: boolean;
  /** Metin hatırlatma değil, zamanı gelince Vira'nın yapacağı istek. */
  run: boolean;
};

/** Zamanlı iş, süresi gelince dolan bir kiralama olarak kuyrukta bekler. */
export async function addReminder(teamId: string, r: Reminder): Promise<void> {
  const key = `reminder:${randomUUID()}`;
  await db.insert(jobs).values({
    teamId, threadKey: key, dedupeKey: key, kind: 'reminder', payload: r, status: 'running', leaseUntil: new Date(r.at),
  });
}

export async function pendingReminders(teamId: string, userId: string) {
  const rows = await db
    .select({ id: jobs.id, payload: jobs.payload })
    .from(jobs)
    .where(and(eq(jobs.teamId, teamId), eq(jobs.kind, 'reminder'), eq(jobs.status, 'running'), sql`${jobs.payload}->>'userId' = ${userId}`))
    .orderBy(jobs.id);
  return rows.map((r) => ({ id: r.id, ...(r.payload as Reminder) }));
}
