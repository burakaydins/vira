import { settingsView } from '../../lib/teams';
import { currentAdmin } from '../../lib/web';
import { connectAppStore, remove, save, saveMember } from './actions';

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  sayi: 'Model adı ve sıfır ya da daha büyük sayılar gerekli.',
  anahtar: 'Anahtar ya da model adı geçersiz; kaydedilmedi.',
  uye: 'Slack üye kimliği U ya da W ile başlar (profil → ⋮ → “Üye kimliğini kopyala”).',
  sonadmin: 'En az bir yönetici kalmalı.',
  yetki: 'Bunu yalnız yöneticiler yapabilir.',
  appstore: 'App Store Connect anahtarı çalışmadı; kaydedilmedi.',
  github: 'GitHub bağlanamadı. Ayarlar sayfasından tekrar dene.',
};

function MemberFields({ admin, reviews }: { admin?: boolean; reviews?: boolean }) {
  return (
    <>
      <label className="check"><input type="checkbox" name="isAdmin" defaultChecked={admin} /> Yönetici</label>
      <label className="check"><input type="checkbox" name="canReplyReviews" defaultChecked={reviews} /> Yorum cevaplayabilir</label>
      <button>Kaydet</button>
    </>
  );
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; hata?: string }> }) {
  const admin = await currentAdmin();
  if (!admin) return <p className="note">Oturum yok. Vira’ya özelden “ayarlar” yazıp giriş bağlantısı al.</p>;
  const view = await settingsView(admin);
  const { ok, hata } = await searchParams;
  const appstore = view.connections.find((c) => c.kind === 'appstore');
  const github = view.connections.find((c) => c.kind === 'github');

  return (
    <>
      <h1>Vira · {view.name}</h1>
      {ok && <p className="note" role="status">Kaydedildi.</p>}
      {hata && <p className="note" role="alert">{ERRORS[hata] ?? 'Kaydedilemedi.'}</p>}

      <section>
        <h2>Yapay zekâ</h2>
        <p className="muted">Bu ay harcanan: {view.spentUsd.toFixed(2)} $ / {view.monthlyLimitUsd} $ (tahmini)</p>
        <form action={save}>
          <label>
            Claude API anahtarı {view.hasKey ? '(bağlı; değiştirmeyeceksen boş bırak)' : '(bağlı değil)'}
            <input type="password" name="anthropicKey" autoComplete="off" placeholder="sk-ant-…" />
          </label>
          <label>Model<input name="model" defaultValue={view.model} required /></label>
          <label>Aylık harcama sınırı ($)<input name="limit" inputMode="decimal" defaultValue={view.monthlyLimitUsd} required /></label>
          <label>Girdi fiyatı ($ / milyon token)<input name="input" inputMode="decimal" defaultValue={view.inputUsdPerMTok} required /></label>
          <label>Çıktı fiyatı ($ / milyon token)<input name="output" inputMode="decimal" defaultValue={view.outputUsdPerMTok} required /></label>
          <label>Önbellekten okuma fiyatı ($ / milyon token)<input name="cacheRead" inputMode="decimal" defaultValue={view.cacheReadUsdPerMTok} required /></label>
          <button>Kaydet</button>
        </form>
      </section>

      <section>
        <h2>GitHub</h2>
        {github ? (
          <form action={remove} className="row">
            <span>Bağlı: {String(github.config.account)}</span>
            <input type="hidden" name="kind" value="github" />
            <button>Bağlantıyı kaldır</button>
          </form>
        ) : (
          <p className="muted">Bağlı değil.</p>
        )}
        <p><a href="/github/connect">{github ? 'Depo seçimini değiştir' : 'GitHub’ı bağla'}</a></p>
      </section>

      <section>
        <h2>App Store Connect</h2>
        {appstore && (
          <form action={remove} className="row">
            <span>Bağlı: anahtar {String(appstore.config.keyId)}</span>
            <input type="hidden" name="kind" value="appstore" />
            <button>Bağlantıyı kaldır</button>
          </form>
        )}
        <form action={connectAppStore}>
          <label>Issuer ID<input name="issuerId" required autoComplete="off" /></label>
          <label>Key ID<input name="keyId" required autoComplete="off" /></label>
          <label>
            Anahtar dosyasının (.p8) içeriği
            <textarea name="p8" rows={5} required autoComplete="off" spellCheck={false} />
          </label>
          <button>{appstore ? 'Anahtarı değiştir' : 'Bağla'}</button>
        </form>
      </section>

      <section>
        <h2>Üyeler</h2>
        {view.members.map((m) => (
          <form key={m.slackUserId} action={saveMember} className="row">
            <code>{m.slackUserId}</code>
            <input type="hidden" name="userId" value={m.slackUserId} />
            <MemberFields admin={m.isAdmin} reviews={m.canReplyReviews} />
          </form>
        ))}
        <form action={saveMember}>
          <label>Başka üye ekle (Slack üye kimliği)<input name="userId" required /></label>
          <div className="row"><MemberFields /></div>
        </form>
      </section>
    </>
  );
}
