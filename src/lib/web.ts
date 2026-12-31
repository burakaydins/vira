import { cookies } from 'next/headers';
import { adminForToken, type Admin } from './teams';

export const SESSION_COOKIE = 'vira_session';
export const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: !!process.env.PUBLIC_URL?.startsWith('https:'),
  path: '/',
});

export async function currentAdmin(): Promise<Admin | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? adminForToken(token) : null;
}
