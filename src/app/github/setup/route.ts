import { randomBytes } from 'node:crypto';
import { appManifest } from '../../../lib/connect/github-app';
import { adminForToken } from '../../../lib/teams';

const cookie = (req: Request, name: string) =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];
const attr = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export async function GET(req: Request) {
  const publicUrl = process.env.PUBLIC_URL!;
  if (!(await adminForToken(cookie(req, 'vira_session') ?? ''))) {
    return new Response(null, { status: 302, headers: { location: `${publicUrl}/giris` } });
  }
  const state = randomBytes(16).toString('hex');
  const html = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Vira · GitHub kurulumu</title>
<body style="font:16px system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem">
<h1>GitHub uygulamasını oluştur</h1>
<p>GitHub’da bir onay sayfası açılır. Uygulama yalnız senin hesabında olur: kodu okur, iş açar (her seferinde sana sorarak)
ve kurum üyeliğini kontrol eder. Anahtarlar doğrudan bu sunucuya gelir; kopyalaman gerekmez.</p>
<form action="https://github.com/settings/apps/new?state=${state}" method="post">
<input type="hidden" name="manifest" value="${attr(JSON.stringify(appManifest(publicUrl)))}">
<button style="font:inherit;padding:.6rem 1rem">GitHub’da devam et</button>
</form>`;
  const secure = publicUrl.startsWith('https:') ? '; Secure' : '';
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'set-cookie': `vira_gh_setup=${state}; HttpOnly; SameSite=Lax; Path=/github; Max-Age=3600${secure}`,
    },
  });
}
