import { flowCookie, html, redirectTo } from '../../../lib/connect/oauth-web';
import { startRaindrop } from '../../../lib/connect/personal-oauth';
import { SettingsError } from '../../../lib/teams';

export async function GET(req: Request) {
  try {
    const { url, cookie } = await startRaindrop(new URL(req.url).searchParams.get('k') ?? '');
    return redirectTo(url, flowCookie(cookie));
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return html('<p>Bağlantının süresi dolmuş. Slack’te “okuma bağla” yaz.</p>', 400);
  }
}
