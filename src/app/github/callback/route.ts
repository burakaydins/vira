import { connectGithub } from '../../../lib/connect/github';
import { exchangeGithubUser } from '../../../lib/connect/github-user';
import { adminForToken } from '../../../lib/teams';

const cookie = (req: Request, name: string) =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];

const page = (body: string, status = 200) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Vira</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem">${body}`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  // Kişinin kendi hesabını bağlaması (yönetici kurulumundan ayrı).
  const mine = cookie(req, 'vira_gh_user');
  if (mine && mine === q.get('state') && q.get('code')) {
    const result = await exchangeGithubUser(cookie(req, 'vira_gh_link') ?? '', q.get('code')!).catch(() => null);
    if (!result) return page('<p>Bağlanamadı. Slack’te “github bağla” yazıp yeniden dene.</p>', 400);
    // GitHub kullanıcı adı yalnız harf, rakam ve tire içerir.
    return page(
      `<h1>Son adım</h1><p>GitHub hesabı: <b>${result.login.replace(/[^A-Za-z0-9-]/g, '')}</b></p><p>Slack’te Vira’ya özelden şunu yaz:</p><p style="font-size:2rem"><code>github ${result.code}</code></p><p>Bu bağlantıyı sen istemediysen kodu kimseye verme.</p>`,
    );
  }
  const state = cookie(req, 'vira_gh_state');
  const admin = await adminForToken(cookie(req, 'vira_session') ?? '');
  const ok =
    !!admin && !!state && state === q.get('state') && !!q.get('code') &&
    (await connectGithub(admin, q.get('code')!, Number(q.get('installation_id'))).catch(() => false));
  return new Response(null, {
    status: 302,
    headers: { location: `${process.env.PUBLIC_URL}/ayarlar?${ok ? 'ok=1' : 'hata=github'}` },
  });
}
