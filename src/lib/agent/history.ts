import { and, eq, sql } from 'drizzle-orm';
import type Anthropic from '@anthropic-ai/sdk';
import { db } from '../../db/client';
import { threads } from '../../db/schema';

export type Thread = {
  fingerprint: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  notes: string[];
};

export async function loadThread(teamId: string, threadKey: string): Promise<Thread> {
  const [row] = await db
    .select()
    .from(threads)
    .where(and(eq(threads.teamId, teamId), eq(threads.threadKey, threadKey)));
  if (!row) return { fingerprint: '', messages: [], notes: [] };
  return {
    fingerprint: row.fingerprint,
    messages: row.messages as Thread['messages'],
    notes: row.notes,
  };
}

export async function saveThread(teamId: string, threadKey: string, t: Thread): Promise<void> {
  await db
    .insert(threads)
    .values({ teamId, threadKey, ...t })
    .onConflictDoUpdate({ target: [threads.teamId, threads.threadKey], set: t });
}

/** Modelin bir sonraki mesajda göreceği not (ör. onaylanan işin sonucu). */
export async function addNote(teamId: string, threadKey: string, note: string): Promise<void> {
  await db
    .insert(threads)
    .values({ teamId, threadKey, notes: [note] })
    .onConflictDoUpdate({
      target: [threads.teamId, threads.threadKey],
      set: { notes: sql`${threads.notes} || ${JSON.stringify([note])}::jsonb` },
    });
}
