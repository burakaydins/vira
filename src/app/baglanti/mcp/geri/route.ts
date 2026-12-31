import { finishMcp } from '../../../../lib/connect/mcp-oauth';
import { flowCookie, readCookie, redirectTo } from '../../../../lib/connect/oauth-web';
import { SettingsError } from '../../../../lib/teams';
import { currentAdmin } from '../../../../lib/web';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const admin = await currentAdmin();
  const base = process.env.PUBLIC_URL;
  if (!admin) return redirectTo(`${base}/giris?hata=1`);
  try {
    await finishMcp(admin, readCookie(req), q.get('state') ?? '', q.get('code') ?? '');
    return redirectTo(`${base}/ayarlar?ok=1`, flowCookie(''));
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return redirectTo(`${base}/ayarlar?hata=${e.code}`, flowCookie(''));
  }
}
