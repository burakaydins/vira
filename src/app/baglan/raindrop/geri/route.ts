import { flowCookie, html, readCookie } from '../../../../lib/connect/oauth-web';
import { finishRaindrop } from '../../../../lib/connect/personal-oauth';
import { SettingsError } from '../../../../lib/teams';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const code = await finishRaindrop(readCookie(req), q.get('state') ?? '', q.get('code') ?? '');
    return html(
      `<h1>Son adım</h1><p>Slack’te Vira’ya özelden şunu yaz:</p><p style="font-size:2rem"><code>okuma ${code}</code></p><p>Bu bağlantıyı sen istemediysen kodu kimseye verme.</p>`,
      200,
      flowCookie(''),
    );
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return html('<p>Bağlanamadı. Slack’te “okuma bağla” ile yeniden dene.</p>', 400, flowCookie(''));
  }
}
