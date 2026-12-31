import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { actions, jobs, sessions } from '../db/schema';

export type NewJob = {
  teamId: string;
  threadKey: string;
  dedupeKey: string;
  kind: 'message' | 'action';
  payload: unknown;
};
export type Job = NewJob & { id: number; attempts: number };

export const LEASE = sql`now() + interval '5 minutes'`;
/** Aynı anda bir ekip için yürüyen en çok iş: biri herkesi bekletmesin. */
const PER_TEAM = 2;

/** Gerekmeyen kayıtları siler. */
export async function cleanup(): Promise<void> {
  const old = sql`now() - interval '30 days'`;
  await db.delete(jobs).where(and(inArray(jobs.status, ['done', 'failed']), lt(jobs.createdAt, old)));
  await db.delete(actions).where(lt(actions.expiresAt, old));
  await db.delete(sessions).where(lt(sessions.expiresAt, sql`now()`));
}

export async function enqueue(job: NewJob): Promise<boolean> {
  const rows = await db.insert(jobs).values(job).onConflictDoNothing().returning({ id: jobs.id });
  return rows.length > 0;
}

/** Sıradaki işi alır. Bir konunun işleri sırayla yürür. */
export async function claim(): Promise<Job | null> {
  return db.transaction(async (tx) => {
    // Alımlar tek tek yapılır: iki işçi aynı konudan iki iş alamaz.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('vira.claim'))`);
    const res = await tx.execute(sql`
      UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_until = ${LEASE}
      WHERE id = (
        SELECT j.id FROM jobs j
        WHERE (j.status = 'queued' OR (j.status = 'running' AND j.lease_until < now()))
          AND NOT EXISTS (
            SELECT 1 FROM jobs e
            WHERE e.team_id = j.team_id AND e.thread_key = j.thread_key
              AND e.id < j.id AND e.status IN ('queued', 'running'))
          AND (SELECT count(*) FROM jobs r
               WHERE r.team_id = j.team_id AND r.id <> j.id
                 AND r.status = 'running' AND r.lease_until >= now()) < ${PER_TEAM}
        ORDER BY j.id LIMIT 1)
      RETURNING id, team_id AS "teamId", thread_key AS "threadKey", dedupe_key AS "dedupeKey",
        kind, payload, attempts`);
    return (res.rows[0] as Job | undefined) ?? null;
  });
}

export async function renew(id: number): Promise<void> {
  await db.update(jobs).set({ leaseUntil: LEASE }).where(eq(jobs.id, id));
}

/** Üretilen cevabı saklar: gönderim tekrarlanırken model yeniden çağrılmaz. */
export async function stash(id: number, payload: unknown): Promise<void> {
  await db.update(jobs).set({ payload }).where(eq(jobs.id, id));
}

/** İşi bırakır; `seconds` sonra yeniden alınır. */
export async function release(id: number, seconds: number): Promise<void> {
  await db
    .update(jobs)
    .set({ leaseUntil: sql`now() + make_interval(secs => ${seconds})` })
    .where(eq(jobs.id, id));
}

export async function finish(id: number, status: 'done' | 'failed'): Promise<void> {
  await db.update(jobs).set({ status, leaseUntil: null }).where(eq(jobs.id, id));
}
