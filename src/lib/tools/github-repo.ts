import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { ToolError } from '../agent/tool';
import { githubClient } from '../connect/github';

/** Ekibin GitHub bağlantısı; yalnız yöneticinin Vira'ya açtığı depolar. */
export async function repoAccess(teamId: string) {
  const [conn] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.teamId, teamId), eq(connections.kind, 'github')));
  if (!conn) return null;
  const client = () => githubClient(Number(conn.config.installationId));

  async function repos(): Promise<string[]> {
    const api = await client();
    const out: string[] = [];
    for (let page = 1; page <= 10; page++) {
      const { repositories } = await api.get(`/installation/repositories?per_page=100&page=${page}`);
      out.push(...repositories.map((r: { full_name: string }) => r.full_name));
      if (repositories.length < 100) break;
    }
    return out;
  }

  /** Kurulum anahtarı herkese açık depoları da okuyabildiği için liste burada denetlenir. */
  async function allowed(name: string): Promise<string> {
    const parts = name.split('/');
    if (parts.length !== 2 || parts.some((p) => !/^[\w.-]+$/.test(p) || p === '.' || p === '..'))
      throw new ToolError('Depo adı "sahip/ad" biçiminde olmalı.');
    const found = (await repos()).find((r) => r.toLowerCase() === name.toLowerCase());
    if (!found) throw new ToolError('Bu depo Vira’ya açılmamış.');
    return found;
  }

  return { client, repos, allowed };
}

export function filePath(path: string): string {
  const segments = path.split('/').filter(Boolean);
  if (segments.some((s) => s === '.' || s === '..')) throw new ToolError('Dosya yolu geçersiz.');
  return segments.map(encodeURIComponent).join('/');
}
