import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { connections } from '../../db/schema';
import { ToolError } from '../agent/tool';
import { open, seal } from '../crypto';
import { redirectUri, stale, type Tokens } from './oauth-flow';
import { refreshTokens } from './oauth-providers';

/**
 * Geçerli erişim anahtarı; süresi dolmak üzereyse yeniler. Satır kilitlenir: yenileme anahtarı
 * tek kullanımlık olan hizmetlerde iki istek aynı anda yenilemeye kalkmasın.
 */
export async function teamAccess(teamId: string, kind: 'gitlab' | 'jira'): Promise<string> {
  const aad = `team:${teamId}:${kind}`;
  const mine = and(eq(connections.teamId, teamId), eq(connections.kind, kind));
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(connections).where(mine).for('update');
    if (!row) throw new ToolError('Bağlantı kaldırılmış.');
    let tokens = JSON.parse(open(row.secret, aad)) as Tokens;
    if (!stale(tokens)) return tokens.access;
    try {
      tokens = await refreshTokens(kind, tokens, redirectUri(`/baglanti/${kind}/geri`));
    } catch {
      throw new ToolError('Bağlantının süresi dolmuş; ayar sayfasından yeniden bağla.');
    }
    await tx.update(connections).set({ secret: seal(JSON.stringify(tokens), aad) }).where(mine);
    return tokens.access;
  });
}
