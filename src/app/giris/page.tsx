import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { consumeLink, linkTeam } from '../../lib/teams';
import { SESSION_COOKIE, cookieOptions } from '../../lib/web';

// Bağlantı yalnız düğmeye basınca harcanır: önizleme botları tüketemez.
export default async function Login({ searchParams }: { searchParams: Promise<{ k?: string; hata?: string }> }) {
  const { k, hata } = await searchParams;

  async function enter(form: FormData) {
    'use server';
    const session = await consumeLink(String(form.get('k')));
    if (!session) redirect('/giris?hata=1');
    (await cookies()).set(SESSION_COOKIE, session, { ...cookieOptions(), maxAge: 8 * 3600 });
    redirect('/ayarlar');
  }

  const team = k && !hata ? await linkTeam(k) : null;
  if (!team)
    return <p className="note">Bağlantı geçersiz ya da süresi dolmuş. Vira’ya özelden “ayarlar” yazıp yenisini al.</p>;
  return (
    <form action={enter}>
      <h1>Vira ayarları</h1>
      <p>
        <strong>{team}</strong> ekibinin ayarları açılacak. Senin ekibin değilse giriş yapma.
      </p>
      <input type="hidden" name="k" value={k} />
      <button>Giriş yap</button>
    </form>
  );
}
