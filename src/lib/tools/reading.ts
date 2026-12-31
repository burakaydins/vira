import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import { personalAccounts } from '../../db/schema';
import { ToolError, type Ctx, type ToolProvider } from '../agent/tool';
import { feedbin, personalOf, raindrop, raindropAccess } from '../connect/personal';

/** Kişisel listeler kanalda görünmesin: yalnız özel mesajda ve yalnız sahibine. */
async function mine(ctx: Ctx) {
  return ctx.threadKey.startsWith('D') ? personalOf(ctx.teamId, ctx.userId) : null;
}
async function need<K extends 'feedbin' | 'raindrop'>(ctx: Ctx, kind: K) {
  const account = (await mine(ctx))?.[kind];
  if (!account) throw new ToolError(`${kind} hesabın bağlı değil. Özelden "okuma bağla" yazabilirsin.`);
  return account as NonNullable<Awaited<ReturnType<typeof mine>>>[K] & {};
}

async function raindropToken(ctx: Ctx) {
  await need(ctx, 'raindrop');
  return raindropAccess(ctx.teamId, ctx.userId, (await mine(ctx))!);
}

export const readingProvider: ToolProvider = async (ctx) => {
  const [any] = await db
    .select({ user: personalAccounts.slackUserId })
    .from(personalAccounts)
    .where(and(eq(personalAccounts.teamId, ctx.teamId), eq(personalAccounts.verified, true)))
    .limit(1);
  if (!any) return [];
  const allowed = async (c: Ctx) => !!(await mine(c));

  return [
    {
      name: 'reading_unread',
      description: 'Kişinin Feedbin’deki okunmamış son yazıları. Yalnız özel mesajda.',
      kind: 'read',
      schema: z.object({}),
      allowed,
      run: async (_i, c) => {
        const api = feedbin(await need(c, 'feedbin'));
        const ids: number[] = await api('/unread_entries.json');
        if (!ids.length) return 'Okunmamış yazı yok.';
        const latest = [...ids].sort((a, b) => b - a).slice(0, 20);
        const entries = await api(`/entries.json?ids=${latest.join(',')}`);
        return entries.map((e: any) => `${e.title ?? '(başlıksız)'} ${e.url}`).join('\n');
      },
    },
    {
      name: 'reading_search',
      description: 'Kişinin Raindrop yer imlerinde arar; query boşsa son eklenenler. Yalnız özel mesajda.',
      kind: 'read',
      schema: z.object({ query: z.string() }),
      allowed,
      run: async ({ query }: { query: string }, c) => {
        const q = new URLSearchParams({ search: query, perpage: '20', sort: '-created' });
        const { items } = await raindrop(await raindropToken(c))(`/raindrops/0?${q}`);
        return items.map((i: any) => `${i.title} ${i.link}`).join('\n') || 'Sonuç yok.';
      },
    },
    {
      name: 'reading_save',
      description: 'Bağlantıyı kişinin Raindrop’una kaydeder. Onay ister.',
      kind: 'write',
      schema: z.object({ url: z.url({ protocol: /^https?$/ }) }),
      allowed,
      preview: async ({ url }: { url: string }) => `Raindrop’a kaydedilecek\n${url}`,
      run: async ({ url }: { url: string }, c) => {
        await raindrop(await raindropToken(c))('/raindrop', 'POST', { link: url, pleaseParse: {} });
        return 'Raindrop’a kaydedildi.';
      },
    },
  ];
};
