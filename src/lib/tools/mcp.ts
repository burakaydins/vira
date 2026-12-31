import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import { actions, mcpServers } from '../../db/schema';
import { modeOf } from '../connect/mcp';
import { ToolError, type Tool, type ToolProvider } from '../agent/tool';
import { mcpAccess } from '../connect/mcp-oauth';
import { McpRejected, mcpConnect } from '../net/mcp-client';

const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export const mcpProvider: ToolProvider = async (ctx) => {
  const servers = await db.select().from(mcpServers).where(eq(mcpServers.teamId, ctx.teamId)).orderBy(mcpServers.id);
  return servers.flatMap((server) =>
    server.tools.flatMap((t, i): Tool<Record<string, unknown>>[] => {
      const mode = modeOf(t);
      if (mode === 'off') return [];
      const call = async (input: Record<string, unknown>) => {
        const { url, token } = await mcpAccess(ctx.teamId, server.id);
        try {
          const result = await (await mcpConnect(url, token)).callTool(t.name, input);
          if (result.isError) throw new ToolError(`${server.name} hata döndürdü: ${result.text.slice(0, 500)}`);
          return result.text || 'Sonuç boş.';
        } catch (e) {
          if (e instanceof McpRejected) throw new ToolError(e.message);
          throw e;
        }
      };
      const preview = (input: Record<string, unknown>) =>
        `Dış bağlantı işlemi\nBağlantı: ${server.name} (${server.host})\nİşlem: ${t.name}\n\n${JSON.stringify(input, null, 2)}`;
      /** Onaysız çalışan iş de kayda geçer. */
      const logged = async (input: Record<string, unknown>) => {
        if (ctx.retry) throw new ToolError('Önceki deneme yarıda kaldı; iki kez yapılmasın diye çalıştırmadım. Yeniden iste.');
        const id = randomUUID();
        await db.insert(actions).values({
          id, teamId: ctx.teamId, threadKey: ctx.threadKey, requester: ctx.userId, tool: `${server.name}: ${t.name}`,
          input, preview: preview(input), status: 'running', expiresAt: sql`now() + interval '24 hours'`,
        });
        let status: 'done' | 'failed' = 'failed';
        try {
          const text = await call(input);
          status = 'done';
          return text;
        } finally {
          await db.update(actions).set({ status }).where(eq(actions.id, id));
        }
      };
      return [{
      // Sunucu ve sıra numarası adı benzersiz yapar.
      name: `mcp${server.id}_${i}_${clean(t.name)}`.slice(0, 64),
      description: `[${server.name}] ${t.description}`,
      kind: mode === 'auto' ? 'read' : 'write',
      schema: z.record(z.string(), z.unknown()),
      inputSchema: t.inputSchema,
      preview: async (input) => preview(input),
      // Onaylanan iş kendi kaydında izlenir; onaysız olanı burada yazılır.
      run: mode === 'auto' ? logged : call,
      }];
    }),
  );
};
