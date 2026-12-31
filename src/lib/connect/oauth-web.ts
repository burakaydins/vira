import { FLOW_COOKIE } from './oauth-flow';

const secure = () => (process.env.PUBLIC_URL?.startsWith('https:') ? '; Secure' : '');
export const flowCookie = (value: string, maxAge = 600) =>
  `${FLOW_COOKIE}=${value ? encodeURIComponent(value) : ''}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${value ? maxAge : 0}${secure()}`;

export const readCookie = (req: Request): string | undefined => {
  const found = req.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${FLOW_COOKIE}=`));
  return found ? decodeURIComponent(found.slice(FLOW_COOKIE.length + 1)) : undefined;
};

export const redirectTo = (location: string, cookie?: string) => {
  const headers = new Headers({ location, 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
  if (cookie !== undefined) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
};

/** Uygulama dışı küçük sayfalar (izin dönüşü, okuma listeleri) için aynı görünüm. */
export const STYLE = `<style>
:root{color-scheme:light dark}
body{font:16px/1.55 system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:2rem 1rem;background:#e8f4fa;color:#12283a;border-top:10px solid #0e6ba8}
h1{color:#0e6ba8}label{font-weight:600}
input{box-sizing:border-box;margin-top:.3rem;padding:.65rem .8rem;font:inherit;border:1.5px solid #cfe0ea;border-radius:12px}
button,.btn{box-sizing:border-box;display:block;width:100%;padding:.8rem 1rem;font:inherit;font-weight:700;text-align:center;text-decoration:none;border:0;border-radius:12px;background:#0e6ba8;color:#fff;cursor:pointer}
code{color:#0b7f79}
@media(prefers-color-scheme:dark){body{background:#081a27;color:#e7f2f8}h1{color:#8fd0f0}code{color:#6fd6cf}}
</style>`;

export const html = (body: string, status = 200, cookie?: string) => {
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  if (cookie !== undefined) headers.append('set-cookie', cookie);
  return new Response(
    `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vira</title>${STYLE}<body>${body}`,
    { status, headers },
  );
};
