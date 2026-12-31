import { randomUUID } from 'node:crypto';
import { safeRequest } from '../net/safe-request';
import { BadKeyError, RateError, RequestRejected } from './errors';
import type { ModelRequest } from './model';

/** OpenAI "chat completions" biçimini konuşan her sunucu: OpenAI, OpenRouter, vLLM, Ollama… */
export const OPENAI_API = 'https://api.openai.com/v1';

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown };

function toMessages(params: ModelRequest) {
  const out: object[] = [{ role: 'system', content: params.system }];
  for (const m of params.messages) {
    const blocks = (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content) as Block[];
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    if (m.role === 'assistant') {
      const calls = blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input) } }));
      out.push({ role: 'assistant', content: text || null, ...(calls.length && { tool_calls: calls }) });
      continue;
    }
    // Araç sonuçları, onları isteyen mesajın hemen ardından gelmeli.
    for (const b of blocks)
      if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: String(b.content) });
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
}

/** Sunucuyu kuranın ortam değişkenine yazdığı adres güvenilirdir (yerel model olabilir). */
export const trusted = (base: string) => base === process.env.OPENAI_COMPATIBLE_BASE_URL?.replace(/\/+$/, '');

export async function openaiPost(base: string, apiKey: string, body: unknown): Promise<{ status: number; data: any }> {
  const url = `${base}/chat/completions`;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
  const init = { headers, body: JSON.stringify(body) };
  // Yöneticinin yazdığı adres korumalı istemciden geçer: yalnız https ve genel ağ, yönlendirme yok.
  const res = trusted(base)
    ? await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180_000), ...init }).then(
        async (r) => ({ status: r.status, text: await r.text() }),
      )
    : await safeRequest(url, { ...init, timeoutMs: 180_000 });
  let data: any = {};
  try {
    data = JSON.parse(res.text);
  } catch {
    // Hata sayfası JSON olmayabilir.
  }
  return { status: res.status, data };
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function openaiMessage(base: string, apiKey: string, model: string, params: ModelRequest) {
  const body = {
    model,
    messages: toMessages(params),
    ...(params.tools.length && {
      tools: params.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.input_schema },
      })),
    }),
  };

  let res: { status: number; data: any };
  for (let attempt = 0; ; attempt++) {
    res = await openaiPost(base, apiKey, body);
    if (![429, 500, 503].includes(res.status) || attempt === 2) break;
    await sleep(1000 * 4 ** attempt);
  }
  if (res.status === 429 || res.status === 503) throw new RateError();
  if (res.status === 401 || res.status === 403) throw new BadKeyError();
  if (res.status === 400) throw new RequestRejected();
  if (res.status >= 300) throw new Error(`model api ${res.status}`);

  const choice = res.data.choices?.[0];
  const content: Block[] = [];
  if (choice?.message?.content) content.push({ type: 'text', text: String(choice.message.content) });
  for (const call of choice?.message?.tool_calls ?? []) {
    let input: unknown = call.function?.arguments ?? '';
    try {
      input = JSON.parse((input as string) || '{}');
    } catch {
      // Bozuk argüman olduğu gibi kalır; araç şeması reddeder.
    }
    content.push({ type: 'tool_use', id: call.id || randomUUID(), name: String(call.function?.name), input });
  }
  const finish: string | undefined = choice?.finish_reason;
  const stop_reason =
    finish === 'length'
      ? 'max_tokens'
      : finish === 'content_filter' || !choice
        ? 'refusal'
        : content.some((b) => b.type === 'tool_use')
          ? 'tool_use'
          : 'end_turn';

  const u = res.data.usage ?? {};
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    content,
    stop_reason,
    usage: {
      input_tokens: (u.prompt_tokens ?? 0) - cached,
      cache_read_input_tokens: cached,
      output_tokens: u.completion_tokens ?? 0,
    },
  };
}
