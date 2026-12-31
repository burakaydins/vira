import Anthropic from '@anthropic-ai/sdk';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { teams, usage } from '../../db/schema';
import { open } from '../crypto';
import { costUsd } from './cost';
import { BadKeyError, BudgetError, NoKeyError } from './errors';
import { geminiMessage } from './gemini';
import { OPENAI_API, openaiMessage } from './openai';

export { BadKeyError, BudgetError, NoKeyError, RateError } from './errors';

export type ModelRequest = {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  tools: Anthropic.Beta.BetaTool[];
};
export type ClientFactory = (apiKey: string) => Anthropic;

const defaultClient: ClientFactory = (apiKey) =>
  new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' });

export const sealedKey = (t: typeof teams.$inferSelect) =>
  ({ anthropic: t.anthropicKey, gemini: t.geminiKey, openai: t.openaiKey })[t.provider];

export async function monthSpend(teamId: string): Promise<number> {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${usage.costUsd}), 0)` })
    .from(usage)
    .where(and(eq(usage.teamId, teamId), gte(usage.createdAt, start)));
  return Number(row.total);
}

/** Tüm model çağrıları buradan geçer: anahtar, harcama sınırı, kayıt. */
export async function callModel(
  teamId: string,
  params: ModelRequest,
  client: ClientFactory = defaultClient,
): Promise<Anthropic.Beta.BetaMessage> {
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  const sealed = team && sealedKey(team);
  if (!team || !sealed) throw new NoKeyError();
  if ((await monthSpend(teamId)) >= team.monthlyLimitUsd) throw new BudgetError();

  const apiKey = open(sealed, `team:${teamId}:${team.provider}`);
  const message =
    team.provider === 'gemini'
      ? await geminiMessage(apiKey, team.model, params)
      : team.provider === 'openai'
        ? ((await openaiMessage(team.apiBaseUrl || OPENAI_API, apiKey, team.model, params)) as unknown as Anthropic.Beta.BetaMessage)
        : await claudeMessage(client(apiKey), team.model, params);

  await db.insert(usage).values({
    teamId,
    costUsd: costUsd(message.usage, {
      input: team.inputUsdPerMTok,
      output: team.outputUsdPerMTok,
      cacheRead: team.cacheReadUsdPerMTok,
    }),
  });
  return message;
}

async function claudeMessage(
  api: Anthropic,
  model: string,
  params: ModelRequest,
): Promise<Anthropic.Beta.BetaMessage> {
  const base = {
    model,
    max_tokens: 64000,
    cache_control: { type: 'ephemeral' as const },
    ...params,
  };
  const send = (extra: object) => api.beta.messages.stream({ ...base, ...extra }).finalMessage();

  let message: Anthropic.Beta.BetaMessage;
  try {
    try {
      message = await send({
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
    } catch (e) {
      // Ekibin seçtiği model bu alanları desteklemiyor olabilir.
      if (!(e instanceof Anthropic.BadRequestError)) throw e;
      // Yedek model blokları yalnız beta başlığıyla geri gönderilebilir.
      message = await send({
        messages: params.messages.map((m) =>
          Array.isArray(m.content)
            ? { ...m, content: m.content.filter((b) => b.type !== 'fallback') }
            : m,
        ),
      });
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new BadKeyError();
    throw e;
  }

  return message;
}
