import { randomBytes } from 'node:crypto';
import { open, seal } from '../crypto';
import { SettingsError } from '../teams';

/** İzin sayfasına gidiş ile dönüş arasındaki bilgi, tarayıcıda şifreli çerezde durur. */
export type Flow = { provider: string; state: string; exp: number } & Record<string, string | number>;

export const FLOW_COOKIE = 'vira_oauth';
export const redirectUri = (path: string) => `${process.env.PUBLIC_URL}${path}`;

export function newFlow(provider: string, data: Record<string, string>): { state: string; cookie: string } {
  const state = randomBytes(16).toString('hex');
  const flow = { ...data, provider, state, exp: Date.now() + 10 * 60_000 };
  return { state, cookie: seal(JSON.stringify(flow), 'oauth-flow') };
}

/** Çerez yoksa, süresi dolmuşsa ya da adresteki durum değeri uymuyorsa hata verir. */
export function readFlow(cookie: string | undefined, state: string): Record<string, string> & { provider: string } {
  try {
    const flow = JSON.parse(open(cookie ?? '', 'oauth-flow')) as Flow;
    if (flow.state === state && flow.exp > Date.now()) return flow as never;
  } catch {
    // Bozuk ya da eksik çerez.
  }
  throw new SettingsError('izin');
}

export type Tokens = { access: string; refresh?: string; expiresAt?: number };

export const tokensFrom = (r: any, previous?: Tokens): Tokens => {
  if (typeof r?.access_token !== 'string') throw new SettingsError('izin');
  return {
    access: r.access_token,
    refresh: r.refresh_token ?? previous?.refresh,
    expiresAt: r.expires_in ? Date.now() + Number(r.expires_in) * 1000 : undefined,
  };
};

export const stale = (t: Tokens) => !!t.expiresAt && t.expiresAt < Date.now() + 60_000;
