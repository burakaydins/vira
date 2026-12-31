import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { BadKeyError, RateError } from './errors';
import type { ModelRequest } from './model';

/** İstek biçimi ya da saklanan geçmiş reddedildi. */
export class GeminiRejected extends Error {}

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';

// Konuşma geçmişi Claude biçiminde tutulur; Gemini'nin imzası bloğun üstünde saklanır.
type Block = {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  signature?: string;
};
type Part = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: unknown };
};

function toContents(messages: ModelRequest['messages']) {
  const names = new Map<string, string>();
  return messages.map((m) => {
    const blocks = (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content) as Block[];
    const parts = blocks.flatMap((b): object[] => {
      const signature = b.signature ? { thoughtSignature: b.signature } : {};
      if (b.type === 'text') return [{ text: b.text, ...signature }];
      if (b.type === 'tool_use') {
        names.set(b.id!, b.name!);
        return [{ functionCall: { id: b.id, name: b.name, args: b.input }, ...signature }];
      }
      if (b.type === 'tool_result') {
        const response = b.is_error ? { error: b.content } : { output: b.content };
        return [{ functionResponse: { id: b.tool_use_id, name: names.get(b.tool_use_id!), response } }];
      }
      return [];
    });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function geminiMessage(
  apiKey: string,
  model: string,
  params: ModelRequest,
  fetchImpl: typeof fetch = fetch,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<Anthropic.Beta.BetaMessage> {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: params.system }] },
    contents: toContents(params.messages),
    ...(params.tools.length && {
      tools: [
        {
          functionDeclarations: params.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parametersJsonSchema: t.input_schema,
          })),
        },
      ],
    }),
  });

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetchImpl(`${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body,
      signal: AbortSignal.timeout(180_000),
    });
    if (![429, 500, 503].includes(res.status) || attempt === 2) break;
    await wait(1000 * 4 ** attempt);
  }
  if (!res.ok) {
    const error = ((await res.json().catch(() => ({}))) as any).error;
    if (res.status === 429 || res.status === 503) throw new RateError();
    if (res.status === 401 || res.status === 403 || error?.details?.some((d: any) => d.reason === 'API_KEY_INVALID'))
      throw new BadKeyError();
    if (res.status === 400) throw new GeminiRejected();
    throw new Error(`gemini ${res.status}`);
  }

  const data = (await res.json()) as any;
  const candidate = data.candidates?.[0];
  const finish: string | undefined = candidate?.finishReason;
  const content = ((candidate?.content?.parts ?? []) as Part[]).flatMap((p): Block[] => {
    const signature = p.thoughtSignature ? { signature: p.thoughtSignature } : {};
    if (p.functionCall)
      return [
        {
          type: 'tool_use',
          id: p.functionCall.id ?? randomUUID(),
          name: p.functionCall.name,
          input: p.functionCall.args ?? {},
          ...signature,
        },
      ];
    return p.text && !p.thought ? [{ type: 'text', text: p.text, ...signature }] : [];
  });
  const stop_reason =
    finish === 'STOP'
      ? content.some((b) => b.type === 'tool_use')
        ? 'tool_use'
        : 'end_turn'
      : finish === 'MAX_TOKENS'
        ? 'max_tokens'
        : 'refusal';

  const u = data.usageMetadata ?? {};
  const cached = u.cachedContentTokenCount ?? 0;
  return {
    content,
    stop_reason,
    usage: {
      input_tokens: (u.promptTokenCount ?? 0) - cached,
      cache_read_input_tokens: cached,
      output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    },
  } as unknown as Anthropic.Beta.BetaMessage;
}
