import { startTeamOAuth, type TeamProvider } from '../../../lib/connect/oauth';
import { flowCookie, redirectTo } from '../../../lib/connect/oauth-web';
import { SettingsError } from '../../../lib/teams';
import { currentAdmin } from '../../../lib/web';

export async function GET(_req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const admin = await currentAdmin();
  const base = process.env.PUBLIC_URL;
  if (!admin) return redirectTo(`${base}/giris?hata=1`);
  if (!['trello', 'gitlab', 'jira'].includes(provider)) return redirectTo(`${base}/ayarlar`);
  try {
    const { url, cookie } = await startTeamOAuth(admin, provider as TeamProvider);
    return redirectTo(url, flowCookie(cookie));
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return redirectTo(`${base}/ayarlar?hata=${e.code}`);
  }
}
