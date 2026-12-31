import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { open, seal } from '../crypto';

export type Kind = typeof connections.$inferSelect.kind;

export async function saveConnection(teamId: string, kind: Kind, secret: unknown, config: Record<string, unknown>) {
  const row = { teamId, kind, secret: seal(JSON.stringify(secret), `team:${teamId}:${kind}`), config };
  await db.insert(connections).values(row).onConflictDoUpdate({ target: [connections.teamId, connections.kind], set: row });
}

export async function loadConnection<S, C>(teamId: string, kind: Kind): Promise<{ secret: S; config: C } | null> {
  const [row] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.teamId, teamId), eq(connections.kind, kind)));
  return row ? { secret: JSON.parse(open(row.secret, `team:${teamId}:${kind}`)) as S, config: row.config as C } : null;
}
