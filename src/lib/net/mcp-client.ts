import { safeRequest } from './safe-request';

/** MCP "Streamable HTTP" istemcisi: araç listesi ve araç çağrısı kadar. */
const PROTOCOL = '2025-06-18';
export type McpTool = { name: string; description: string; inputSchema: Record<string, unknown> };
export class McpRejected extends Error {
  constructor(message: string, readonly status = 0, readonly challenge = '') {
    super(message);
  }
}

function answer(text: string, sse: boolean, id: number): any {
  const messages = sse
    ? text
        .split(/\r?\n\r?\n/)
        .map((block) => block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'))
    : [text];
  for (const m of messages) {
    try {
      const parsed = JSON.parse(m);
      if (parsed.id === id && ('result' in parsed || 'error' in parsed)) return parsed;
    } catch {
      // Yarım ya da boş blok.
    }
  }
  return null;
}

export async function mcpConnect(url: string, token: string) {
  let session: string | undefined;
  let next = 1;

  async function send(method: string, params: unknown, notify = false): Promise<any> {
    const id = notify ? undefined : next++;
    const res = await safeRequest(url, {
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(session ? { 'mcp-session-id': session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      until: id === undefined ? undefined : (text) => answer(text, true, id) !== null,
    });
    if (res.status >= 400 && res.status < 500) throw new McpRejected(`Sunucu isteği reddetti (${res.status}).`, res.status, res.headers['www-authenticate'] ?? '');
    if (res.status >= 300) throw new Error(`mcp ${res.status}`);
    session = res.headers['mcp-session-id'] ?? session;
    if (id === undefined) return;
    const message = answer(res.text, /event-stream/.test(res.headers['content-type'] ?? ''), id);
    if (!message) throw new Error('mcp: yanıt yok');
    if (message.error) throw new McpRejected(String(message.error.message ?? 'Sunucu hata döndürdü.').slice(0, 300));
    return message.result;
  }

  await send('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'vira', version: '1' } });
  await send('notifications/initialized', {}, true);

  return {
    async listTools(): Promise<McpTool[]> {
      const out: McpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const result = await send('tools/list', cursor ? { cursor } : {});
        out.push(
          ...result.tools.map((t: any) => ({
            name: String(t.name),
            description: String(t.description ?? '').slice(0, 1000),
            inputSchema: t.inputSchema ?? { type: 'object' },
          })),
        );
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
    async callTool(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
      const result = await send('tools/call', { name, arguments: args });
      const text = (result.content ?? [])
        .map((c: any) => (c.type === 'text' ? c.text : `[${c.type}]`))
        .join('\n')
        .slice(0, 50_000);
      return { text, isError: !!result.isError };
    },
  };
}
