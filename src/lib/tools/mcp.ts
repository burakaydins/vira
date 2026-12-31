import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import { mcpServers } from '../../db/schema';
import { ToolError, type Tool, type ToolProvider } from '../agent/tool';
import { mcpAccess } from '../connect/mcp-oauth';
import { McpRejected, mcpConnect } from '../net/mcp-client';

const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export const mcpProvider: ToolProvider = async (ctx) => {
  const servers = await db.select().from(mcpServers).where(eq(mcpServers.teamId, ctx.teamId)).orderBy(mcpServers.id);
  return servers.flatMap((server) =>
    server.tools.map((t, i): Tool<Record<string, unknown>> => ({
      // Sunucu ve sıra numarası adı benzersiz yapar.
      name: `mcp${server.id}_${i}_${clean(t.name)}`.slice(0, 64),
      description: `[${server.name}] ${t.description}`,
      kind: t.readOnly ? 'read' : 'write',
      schema: z.record(z.string(), z.unknown()),
      inputSchema: t.inputSchema,
      preview: async (input) =>
        `Dış bağlantı işlemi\nBağlantı: ${server.name} (${server.host})\nİşlem: ${t.name}\n\n${JSON.stringify(input, null, 2)}`,
      run: async (input) => {
        const { url, token } = await mcpAccess(ctx.teamId, server.id);
        try {
          const result = await (await mcpConnect(url, token)).callTool(t.name, input);
          if (result.isError) throw new ToolError(`${server.name} hata döndürdü: ${result.text.slice(0, 500)}`);
          return result.text || 'Sonuç boş.';
        } catch (e) {
          if (e instanceof McpRejected) throw new ToolError(e.message);
          throw e;
        }
      },
    })),
  );
};
