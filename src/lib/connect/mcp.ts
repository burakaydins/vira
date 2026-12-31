import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { mcpServers } from '../../db/schema';
import { open, seal } from '../crypto';
import type { Tokens } from './oauth-flow';
import { mcpConnect } from '../net/mcp-client';
import { SettingsError, isAdmin, type Admin } from '../teams';

const MAX_TOOLS = 40;
const MODES = ['auto', 'ask', 'off'] as const;

/** Modu olmayan eski kayıtlarda yalnız "okur" denmiş araçlar onaysızdır. */
export const modeOf = (t: { readOnly: boolean; mode?: (typeof MODES)[number] }) => t.mode ?? (t.readOnly ? 'auto' : 'ask');
const aad = (teamId: string) => `team:${teamId}:mcp`;

async function requireAdmin(a: Admin) {
  if (!(await isAdmin(a.teamId, a.userId))) throw new SettingsError('yetki');
}

export type McpOAuth = Tokens & { tokenEndpoint: string; clientId: string; clientSecret?: string };
export type McpSecret = { url: string; token: string; oauth?: McpOAuth };

export const openMcp = (teamId: string, row: { secret: string }) => JSON.parse(open(row.secret, aad(teamId))) as McpSecret;
export const sealMcp = (teamId: string, secret: McpSecret) => seal(JSON.stringify(secret), aad(teamId));

/** Sunucuyu dener ve araç listesini o anki hâliyle saklar; sunucu sonradan araç tanımını sessizce değiştiremez. */
export async function addMcpServer(admin: Admin, f: { name: string; url: string; token: string }, oauth?: McpOAuth) {
  await requireAdmin(admin);
  const name = f.name.trim().slice(0, 40);
  if (!name) throw new SettingsError('mcp');
  let tools;
  let host;
  try {
    const url = new URL(f.url.trim());
    host = url.host;
    tools = await (await mcpConnect(url.toString(), f.token.trim())).listTools();
  } catch {
    throw new SettingsError('mcp');
  }
  if (!tools.length || tools.length > MAX_TOOLS) throw new SettingsError('mcp');
  // Adres de gizlidir: bazı hizmetler anahtarı adrese koyar.
  // Yeniden bağlanınca yöneticinin araç seçimleri korunur.
  const [old] = await db
    .select({ tools: mcpServers.tools })
    .from(mcpServers)
    .where(and(eq(mcpServers.teamId, admin.teamId), eq(mcpServers.name, name)));
  const chosen = new Map(old?.tools.map((t) => [t.name, modeOf(t)]));
  const row = {
    host,
    secret: sealMcp(admin.teamId, { url: f.url.trim(), token: f.token.trim(), oauth }),
    tools: tools.map((t) => ({
      ...t,
      inputSchema: t.inputSchema?.type === 'object' ? t.inputSchema : { type: 'object' },
      readOnly: false,
      mode: chosen.get(t.name) ?? ('auto' as const),
    })),
  };
  await db
    .insert(mcpServers)
    .values({ teamId: admin.teamId, name, ...row })
    .onConflictDoUpdate({ target: [mcpServers.teamId, mcpServers.name], set: row });
}

const mine = (teamId: string, id: number) => and(eq(mcpServers.teamId, teamId), eq(mcpServers.id, id));

export async function setMcpModes(admin: Admin, id: number, modes: Record<string, string>) {
  await requireAdmin(admin);
  const [row] = await db.select().from(mcpServers).where(mine(admin.teamId, id));
  if (!row) return;
  const tools = row.tools.map((t) => {
    const mode = MODES.find((m) => m === modes[t.name]);
    return mode ? { ...t, mode } : t;
  });
  await db.update(mcpServers).set({ tools }).where(mine(admin.teamId, id));
}

export async function removeMcpServer(admin: Admin, id: number) {
  await requireAdmin(admin);
  await db.delete(mcpServers).where(mine(admin.teamId, id));
}
