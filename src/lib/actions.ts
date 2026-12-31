import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { actions, jobs } from '../db/schema';
import { addNote } from './agent/history';
import { ToolError, type Ctx, type Tool, type ToolProvider } from './agent/tool';
import type { SlackApi } from './slack/api';
import { toolsFor } from './tools';

const MAX_PREVIEW = 12_000;

const target = (threadKey: string) => threadKey.split(':') as [string, string | undefined];

function card(id: string, preview: string): unknown[] {
  const parts = preview.match(/[\s\S]{1,3000}/g) ?? [''];
  const button = (text: string, action_id: string, style: string) => ({
    type: 'button', text: { type: 'plain_text', text }, action_id, value: id, style,
  });
  return [
    ...parts.map((text) => ({ type: 'section', text: { type: 'plain_text', text } })),
    { type: 'actions', elements: [button('Onayla', 'approve', 'primary'), button('Vazgeç', 'reject', 'danger')] },
  ];
}

export async function propose(ctx: Ctx, tool: Tool, input: unknown, slack: SlackApi): Promise<void> {
  const preview = await tool.preview!(input, ctx);
  if (preview.length > MAX_PREVIEW) throw new ToolError('İçerik onay kartına sığmıyor, kısalt.');
  const id = randomUUID();
  await db.insert(actions).values({
    id,
    teamId: ctx.teamId,
    threadKey: ctx.threadKey,
    requester: ctx.userId,
    tool: tool.name,
    input,
    preview,
    expiresAt: sql`now() + interval '24 hours'`,
  });
  const [channel, threadTs] = target(ctx.threadKey);
  await slack.post(channel, threadTs, 'Onayın gerekiyor', card(id, preview));
}

export type Decision = 'queued' | 'cancelled' | 'denied' | 'gone';

export async function decide(
  actionId: string,
  teamId: string,
  userId: string,
  approve: boolean,
): Promise<Decision> {
  const mine = and(eq(actions.id, actionId), eq(actions.teamId, teamId));
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(actions).where(mine);
    if (!row) return 'gone';
    if (row.requester !== userId) return 'denied';
    const changed = await tx
      .update(actions)
      .set({ status: approve ? 'approved' : 'cancelled' })
      .where(and(mine, eq(actions.status, 'pending'), gt(actions.expiresAt, sql`now()`)))
      .returning({ id: actions.id });
    if (!changed.length) return 'gone';
    if (!approve) return 'cancelled';
    // Onay ve kuyruğa ekleme birlikte olur; onaylanan iş kaybolmaz.
    await tx.insert(jobs).values({
      teamId,
      threadKey: row.threadKey,
      dedupeKey: `action:${actionId}`,
      kind: 'action',
      payload: { actionId },
    });
    return 'queued';
  });
}

const UNKNOWN = 'Bu işin sonucu bilinmiyor. Yapılıp yapılmadığını kontrol et.';

/** İşi en çok bir kez yapar; sonuç yazılamadıysa yeniden çağrıldığında yalnız sonucu yazar. */
export async function execute(
  actionId: string,
  teamId: string,
  deps: { slack: (teamId: string) => SlackApi; providers?: ToolProvider[] },
): Promise<void> {
  const mine = and(eq(actions.id, actionId), eq(actions.teamId, teamId));
  async function settle(status: 'done' | 'failed' | 'unknown', result: string) {
    const [a] = await db
      .update(actions)
      .set({ status, result })
      .where(and(mine, eq(actions.status, 'running')))
      .returning();
    if (a) await addNote(teamId, a.threadKey, `${a.tool}: ${result}`);
  }

  const [row] = await db
    .update(actions)
    .set({ status: 'running' })
    .where(and(mine, eq(actions.status, 'approved')))
    .returning();
  if (row) {
    const ctx: Ctx = { teamId, userId: row.requester, threadKey: row.threadKey };
    let status: 'done' | 'failed' | 'unknown' = 'done';
    let result: string;
    try {
      const tool = (await toolsFor(ctx, deps.providers)).find((t) => t.name === row.tool);
      if (!tool || (tool.allowed && !(await tool.allowed(ctx))))
        throw new ToolError('Bu iş için artık yetkin ya da bağlantı yok.');
      const input = tool.schema.safeParse(row.input);
      if (!input.success) throw new ToolError('Onaylanan girdi artık geçerli değil.');
      result = await tool.run(input.data, ctx);
    } catch (e) {
      status = e instanceof ToolError ? 'failed' : 'unknown';
      result = e instanceof ToolError ? `Yapılamadı: ${e.message}` : UNKNOWN;
    }
    await settle(status, result);
  } else {
    // Daha önce başlayıp bitmemiş: tekrar çalıştırmak işi iki kez yapabilir.
    await settle('unknown', UNKNOWN);
  }

  const [done] = await db.select().from(actions).where(mine);
  if (!done || done.result === null || done.reported) return;
  const [channel, threadTs] = target(done.threadKey);
  await deps.slack(teamId).post(channel, threadTs, done.result);
  await db.update(actions).set({ reported: true }).where(mine);
}
