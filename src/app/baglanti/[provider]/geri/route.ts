import { finishTeamOAuth } from '../../../../lib/connect/oauth';
import { flowCookie, html, readCookie, redirectTo } from '../../../../lib/connect/oauth-web';
import { SettingsError } from '../../../../lib/teams';
import { currentAdmin } from '../../../../lib/web';

async function finish(req: Request, state: string, code: string) {
  const admin = await currentAdmin();
  const base = process.env.PUBLIC_URL;
  if (!admin) return redirectTo(`${base}/giris?hata=1`);
  try {
    await finishTeamOAuth(admin, readCookie(req), state, code);
    return redirectTo(`${base}/ayarlar?ok=1`, flowCookie(''));
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return redirectTo(`${base}/ayarlar?hata=${e.code}`, flowCookie(''));
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const q = new URL(req.url).searchParams;
  // Trello anahtarı adresin # bölümünde döndürür; sunucuya ancak sayfa gönderirse ulaşır.
  if ((await params).provider === 'trello')
    return html(`<p>Trello bağlanıyor…</p>
<form method="post"><input type="hidden" name="state"><input type="hidden" name="token"></form>
<script>
const form = document.forms[0];
form.state.value = new URLSearchParams(location.search).get('state') || '';
form.token.value = new URLSearchParams(location.hash.slice(1)).get('token') || '';
history.replaceState(null, '', location.pathname);
form.submit();
</script>`);
  return finish(req, q.get('state') ?? '', q.get('code') ?? '');
}

export async function POST(req: Request) {
  const form = await req.formData();
  return finish(req, String(form.get('state') ?? ''), String(form.get('token') ?? ''));
}
