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

export const html = (body: string, status = 200, cookie?: string) => {
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  if (cookie !== undefined) headers.append('set-cookie', cookie);
  return new Response(
    `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vira</title><body style="font-family:system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem">${body}`,
    { status, headers },
  );
};
