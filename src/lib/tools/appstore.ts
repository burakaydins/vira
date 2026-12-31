import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import { connections, members } from '../../db/schema';
import { ToolError, type Ctx, type ToolProvider } from '../agent/tool';
import { ascRequest } from '../connect/appstore';
import { open } from '../crypto';

const MAX_LOG = 60_000;

/** Kimlik adres yoluna girdiği için sıkı denetlenir. */
function id(value: string): string {
  if (!/^[\w-]+$/.test(value)) throw new ToolError('Kimlik geçersiz.');
  return value;
}

async function canReply(ctx: Ctx): Promise<boolean> {
  const [m] = await db
    .select()
    .from(members)
    .where(and(eq(members.teamId, ctx.teamId), eq(members.slackUserId, ctx.userId)));
  return !!m?.canReplyReviews;
}

// Test uzmanının e-postası bilerek alınmaz.
const FEEDBACK_FIELDS = ['createdDate', 'comment', 'deviceModel', 'osVersion', 'locale', 'buildBundleId'];
const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));

export const appStoreProvider: ToolProvider = async (ctx) => {
  const [conn] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.teamId, ctx.teamId), eq(connections.kind, 'appstore')));
  if (!conn) return [];
  const call = (path: string, body?: unknown) =>
    ascRequest(
      {
        issuerId: String(conn.config.issuerId),
        keyId: String(conn.config.keyId),
        p8: open(conn.secret, `team:${ctx.teamId}:appstore`),
      },
      path,
      body,
    );
  const list = (data: any[], fields: string[]) =>
    data.map((d) => JSON.stringify({ id: d.id, ...pick(d.attributes ?? {}, fields) })).join('\n') || 'Kayıt yok.';

  const app = z.object({ appId: z.string().describe('asc_list_apps sonucundaki id') });
  const reply = z.object({ reviewId: z.string(), response: z.string().min(1).max(5900) });

  return [
    {
      name: 'asc_list_apps',
      description: 'App Store Connect’teki uygulamaları listeler.',
      kind: 'read',
      schema: z.object({}),
      run: async () => list((await call('/v1/apps?limit=50')).data, ['name', 'bundleId']),
    },
    {
      name: 'asc_list_reviews',
      description: 'Uygulamanın en yeni App Store yorumları.',
      kind: 'read',
      schema: app,
      run: async ({ appId }: z.infer<typeof app>) =>
        list(
          (await call(`/v1/apps/${id(appId)}/customerReviews?sort=-createdDate&limit=30`)).data,
          ['createdDate', 'rating', 'title', 'body', 'territory', 'reviewerNickname'],
        ),
    },
    {
      name: 'asc_list_feedback',
      description: 'TestFlight çökme ve ekran görüntülü geri bildirimleri.',
      kind: 'read',
      schema: app,
      run: async ({ appId }: z.infer<typeof app>) => {
        const q = 'sort=-createdDate&limit=20';
        const crashes = await call(`/v1/apps/${id(appId)}/betaFeedbackCrashSubmissions?${q}`);
        const shots = await call(`/v1/apps/${id(appId)}/betaFeedbackScreenshotSubmissions?${q}`);
        return `Çökmeler:\n${list(crashes.data, FEEDBACK_FIELDS)}\n\nEkran görüntülü:\n${list(shots.data, FEEDBACK_FIELDS)}`;
      },
    },
    {
      name: 'asc_get_crash_log',
      description: 'Bir TestFlight çökme bildiriminin çökme kaydı.',
      kind: 'read',
      schema: z.object({ feedbackId: z.string() }),
      run: async ({ feedbackId }: { feedbackId: string }) => {
        const res = await call(`/v1/betaFeedbackCrashSubmissions/${id(feedbackId)}/crashLog`);
        const log: string = res.data?.attributes?.logText ?? 'Çökme kaydı yok.';
        return log.length > MAX_LOG ? `${log.slice(0, MAX_LOG)}\n… (kayıt kesildi)` : log;
      },
    },
    {
      name: 'asc_version_status',
      description: 'Uygulama sürümlerinin ve App Store incelemesinin durumu.',
      kind: 'read',
      schema: app,
      run: async ({ appId }: z.infer<typeof app>) =>
        list(
          (await call(`/v1/apps/${id(appId)}/appStoreVersions?limit=10`)).data,
          ['versionString', 'platform', 'appVersionState', 'appStoreState', 'createdDate'],
        ),
    },
    {
      name: 'asc_reply_review',
      description: 'Bir App Store yorumuna herkese açık cevap yazar. Onay ister; yalnız yöneticinin seçtiği üyeler kullanabilir.',
      kind: 'write',
      schema: reply,
      allowed: canReply,
      preview: async ({ reviewId, response }: z.infer<typeof reply>) => {
        const { data, included } = await call(`/v1/customerReviews/${id(reviewId)}?include=response`);
        const a = data.attributes;
        const old = included?.find((i: any) => i.type === 'customerReviewResponses')?.attributes
          ?.responseBody;
        const replaces = old ? `\n\nBu yorumun bir cevabı var ve değişecek:\n${old}` : '';
        return `App Store yorumuna herkese açık cevap yazılacak\n\nYorum (${a.rating}/5, ${a.territory}): ${a.title ?? ''}\n${a.body ?? ''}${replaces}\n\nCevap:\n${response}`;
      },
      run: async ({ reviewId, response }: z.infer<typeof reply>) => {
        await call('/v1/customerReviewResponses', {
          data: {
            type: 'customerReviewResponses',
            attributes: { responseBody: response },
            relationships: { review: { data: { type: 'customerReviews', id: id(reviewId) } } },
          },
        });
        return 'Cevap gönderildi. App Store’da görünmesi zaman alabilir.';
      },
    },
  ];
};
