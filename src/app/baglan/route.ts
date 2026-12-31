import { configured } from '../../lib/connect/oauth-providers';
import { personalLinkValid, savePersonal } from '../../lib/connect/personal';

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vira · Okuma listeleri</title><body style="font-family:system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem">${body}`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
  );
const expired = () => page('<p>Bağlantının süresi dolmuş. Slack’te “okuma bağla” yaz.</p>', 400);
const field = (name: string, label: string, type: string) =>
  `<p><label>${label}<br><input name="${name}" type="${type}" autocomplete="off" style="width:100%"></label></p>`;

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get('k') ?? '';
  if (!/^[0-9a-f]{64}$/.test(token) || !(await personalLinkValid(token))) return expired();
  return page(
    `<h1>Okuma listeleri</h1><p>Yalnız kullandığın hizmeti doldur. Bu bilgiler yalnız senin özel mesajlarında kullanılır.</p>
${configured('raindrop') ? `<p><a href="/baglan/raindrop?k=${token}" style="font-size:1.2rem">Raindrop’a tek tıkla bağlan</a></p>` : ''}
<form method="post"><input type="hidden" name="k" value="${token}">
${field('feedbinEmail', 'Feedbin e-postası', 'email')}${field('feedbinPassword', 'Feedbin şifresi', 'password')}${field('raindropToken', 'Raindrop test anahtarı', 'password')}
<button>Bağla</button></form>`,
  );
}

export async function POST(req: Request) {
  const form = await req.formData();
  const get = (k: string) => String(form.get(k) ?? '');
  const code = await savePersonal(get('k'), {
    feedbinEmail: get('feedbinEmail'),
    feedbinPassword: get('feedbinPassword'),
    raindropToken: get('raindropToken'),
  });
  if (!code) return page('<p>Bağlanamadı: bilgileri kontrol edip Slack’te “okuma bağla” ile yeniden dene.</p>', 400);
  return page(
    `<h1>Son adım</h1><p>Slack’te Vira’ya özelden şunu yaz:</p><p style="font-size:2rem"><code>okuma ${code}</code></p><p>Bu bağlantıyı sen istemediysen kodu kimseye verme.</p>`,
  );
}
