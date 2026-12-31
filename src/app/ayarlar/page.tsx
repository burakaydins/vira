import { activityView, settingsView } from '../../lib/teams';
import { currentAdmin } from '../../lib/web';
import { modeOf } from '../../lib/connect/mcp';
import { configured } from '../../lib/connect/oauth-providers';
import { addGitlab, addJira, addMcp, addTrello, chooseShared, dropMcp, saveMcp, connectAppStore, remove, removeTeam, save, saveMember } from './actions';

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  sayi: 'Model adı ve sıfır ya da daha büyük sayılar gerekli.',
  anahtar: 'Anahtar ya da model adı geçersiz; kaydedilmedi.',
  uye: 'Slack üye kimliği U ya da W ile başlar (profil → ⋮ → “Üye kimliğini kopyala”).',
  sonadmin: 'En az bir yönetici kalmalı.',
  yetki: 'Bunu yalnız yöneticiler yapabilir.',
  appstore: 'App Store Connect anahtarı çalışmadı; kaydedilmedi.',
  onay: 'Silmek için kutuya SİL yaz.',
  github: 'GitHub bağlanamadı. Ayarlar sayfasından tekrar dene.',
  jira: 'Jira bağlanamadı: adresi, anahtarı ve proje anahtarlarını kontrol et.',
  trello: 'Trello bağlanamadı: Trello API anahtarını ya da token’ı kabul etmedi.',
  izin: 'İzin alınamadı ya da süresi doldu. Düğmeden yeniden dene.',
  secim: 'En az bir öğe seç.',
  trellopano: 'Trello anahtarları doğru, ama bu adda bir pano bulunamadı. Pano adını kontrol et.',
  gitlab: 'GitLab bağlanamadı: anahtarı ve proje yollarını kontrol et.',
  adres: 'API adresi https ile başlamalı.',
  adresanahtar: 'API adresini değiştirirken anahtarı yeniden gir.',
  model: 'Bu sağlayıcı için model adını ve fiyatları yaz.',
  mcp: 'MCP sunucusu eklenemedi: https adresini ve anahtarı kontrol et (en çok 40 araç).',
};

const STATUS: Record<string, string> = {
  pending: 'onay bekliyor', approved: 'sırada', running: 'yapılıyor', done: 'yapıldı',
  failed: 'yapılamadı', cancelled: 'vazgeçildi', unknown: 'sonucu belirsiz',
};

const PRESETS = [
  ['Linear', 'https://mcp.linear.app/mcp'],
  ['Notion', 'https://mcp.notion.com/mcp'],
  ['Sentry', 'https://mcp.sentry.dev/mcp'],
] as const;

/** Tek tık düğmesi, seçim listesi ve bağlantıyı kaldırma. */
function OneClick({ kind, name, connection }: { kind: 'trello' | 'gitlab' | 'jira'; name: string; connection?: { config: Record<string, unknown> } }) {
  const available = connection?.config.available as { id: string; name: string }[] | undefined;
  const chosen = (connection?.config[kind === 'trello' ? 'boards' : 'projects'] ?? []) as (string | { id: string })[];
  const ids = chosen.map((c) => (typeof c === 'string' ? c : c.id));
  return (
    <>
      {available && (
        <form action={chooseShared}>
          <input type="hidden" name="provider" value={kind} />
          <p>{ids.length ? 'Vira yalnız işaretlilere dokunur.' : <b>Son adım: hangilerini açacağını seç ve kaydet.</b>}</p>
          {available.map((r) => (
            <label key={r.id} className="check">
              <input type="checkbox" name="id" value={r.id} defaultChecked={!ids.length || ids.includes(r.id)} />
              {r.name}
            </label>
          ))}
          <button>Kaydet</button>
        </form>
      )}
      {configured(kind) ? (
        <a className={connection ? 'btn secondary stack' : 'btn stack'} href={`/baglanti/${kind}`}>{connection ? `${name} izinlerini yenile` : `${name}: tek tıkla bağlan`}</a>
      ) : (
        <p className="muted">Tek tıkla bağlanmak için sunucuyu kuran kişi {kind === 'trello' ? 'TRELLO_API_KEY' : `${kind.toUpperCase()}_CLIENT_ID ve ${kind.toUpperCase()}_CLIENT_SECRET`} ayarını ekler (README).</p>
      )}
    </>
  );
}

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
  const activity = await activityView(admin);
  const { ok, hata } = await searchParams;
  const appstore = view.connections.find((c) => c.kind === 'appstore');
  const github = view.connections.find((c) => c.kind === 'github');

  return (
    <>
      <h1>{view.name}: ayarlar</h1>
      {ok && <p className="note" role="status">Kaydedildi.</p>}
      {hata && <p className="note" role="alert">{ERRORS[hata] ?? 'Kaydedilemedi.'}</p>}

      <section className="ai">
        <h2>Yapay zekâ</h2>
        <p className="muted">Bu ay harcanan: {view.spentUsd.toFixed(2)} $ / {view.monthlyLimitUsd} $ (tahmini)</p>
        <form action={save}>
          <label>
            Sağlayıcı
            <select name="provider" defaultValue={view.provider} key={view.provider}>
              <option value="anthropic">Claude (Anthropic)</option>
              <option value="gemini">Gemini (Google)</option>
              <option value="openai">OpenAI uyumlu API</option>
            </select>
          </label>
          <label>
            API adresi (yalnız OpenAI uyumlu)
            <input name="baseUrl" type="url" defaultValue={view.baseUrl} key={view.baseUrl} placeholder="https://api.openai.com/v1" autoComplete="off" />
          </label>
          <label>
            API anahtarı {view.hasKey ? '(bağlı; değiştirmeyeceksen boş bırak)' : '(bağlı değil)'}
            <input type="password" name="apiKey" autoComplete="off" />
          </label>
          <p className="muted">
            Claude ya da Gemini’ye geçerken model ve fiyatları olduğu gibi bırakırsan yenileri gelir. OpenAI uyumlu
            API’de (OpenAI, OpenRouter, kendi sunucun) model adını ve fiyatları sen yaz; web araması orada yoktur.
            Gemini’nin ücretsiz katmanında gönderilen veriler Google tarafından ürün geliştirmede kullanılabilir.
          </p>
          <label>Model<input name="model" defaultValue={view.model} key={view.model} required /></label>
          <label>Aylık harcama sınırı ($)<input name="limit" inputMode="decimal" defaultValue={view.monthlyLimitUsd} key={view.monthlyLimitUsd} required /></label>
          <label>Girdi fiyatı ($ / milyon token)<input name="input" inputMode="decimal" defaultValue={view.inputUsdPerMTok} key={view.inputUsdPerMTok} required /></label>
          <label>Çıktı fiyatı ($ / milyon token)<input name="output" inputMode="decimal" defaultValue={view.outputUsdPerMTok} key={view.outputUsdPerMTok} required /></label>
          <label>Önbellekten okuma fiyatı ($ / milyon token)<input name="cacheRead" inputMode="decimal" defaultValue={view.cacheReadUsdPerMTok} key={view.cacheReadUsdPerMTok} required /></label>
          <button>Kaydet</button>
        </form>
      </section>

      <section className="ai">
        <h2>Kullanım</h2>
        <p>Bu ay {activity.month.calls} model çağrısı, tahmini {activity.month.costUsd.toFixed(2)} $.</p>
        {activity.actions.length > 0 && (
          <ul>
            {activity.actions.map((a, i) => (
              <li key={i}>
                {a.at.toLocaleDateString('tr-TR')} · {a.tool} · {a.requester} · {STATUS[a.status] ?? a.status}
              </li>
            ))}
          </ul>
        )}
        <a className="btn secondary" href="/ayarlar/disa-aktar">Verilerimizi indir (JSON)</a>
      </section>

      <section>
        <h2>GitHub</h2>
        {github ? (
          <form action={remove} className="row">
            <span className="status">Bağlı: {String(github.config.account)}</span>
            <input type="hidden" name="kind" value="github" />
            <button className="secondary">Bağlantıyı kaldır</button>
          </form>
        ) : (
          <p className="muted">Bağlı değil.</p>
        )}
        <a className={github ? 'btn secondary stack' : 'btn stack'} href="/github/connect">{github ? 'Depo seçimini değiştir' : 'GitHub’ı bağla'}</a>
      </section>

      <section>
        <h2>App Store Connect</h2>
        {appstore && (
          <form action={remove} className="row">
            <span className="status">Bağlı: anahtar {String(appstore.config.keyId)}</span>
            <input type="hidden" name="kind" value="appstore" />
            <button className="secondary">Bağlantıyı kaldır</button>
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
        <h2>Jira</h2>
        {view.connections.some((c) => c.kind === 'jira') && (
          <form action={remove} className="row">
            <span className="status">Bağlı: {String(view.connections.find((c) => c.kind === 'jira')!.config.site)}</span>
            <input type="hidden" name="kind" value="jira" />
            <button className="secondary">Bağlantıyı kaldır</button>
          </form>
        )}
        <OneClick kind="jira" name="Jira" connection={view.connections.find((c) => c.kind === 'jira')} />
        <details>
          <summary>Elle anahtar girerek bağla</summary>
          <form action={addJira}>
            <label>Adres (https://ekibiniz.atlassian.net)<input name="site" type="url" required autoComplete="off" /></label>
            <label>Hesap e-postası<input name="email" type="email" required autoComplete="off" /></label>
            <label>API anahtarı<input name="token" type="password" required autoComplete="off" /></label>
            <label>Proje anahtarları (virgülle)<input name="projects" type="text" required autoComplete="off" /></label>
            <button>Bağla</button>
          </form>
        </details>
      </section>

      <section>
        <h2>Trello</h2>
        {view.connections.some((c) => c.kind === 'trello') && (
          <form action={remove} className="row">
            <span className="status">Bağlı: {(view.connections.find((c) => c.kind === 'trello')!.config.boards as { name: string }[]).map((b) => b.name).join(', ') || 'seçim bekliyor'}</span>
            <input type="hidden" name="kind" value="trello" />
            <button className="secondary">Bağlantıyı kaldır</button>
          </form>
        )}
        <OneClick kind="trello" name="Trello" connection={view.connections.find((c) => c.kind === 'trello')} />
        <details>
          <summary>Elle anahtar girerek bağla</summary>
          <form action={addTrello}>
            <label>API key<input name="key" type="password" required autoComplete="off" /></label>
            <label>Token<input name="token" type="password" required autoComplete="off" /></label>
            <label>Pano adları (virgülle)<input name="boards" type="text" required autoComplete="off" /></label>
            <button>Bağla</button>
          </form>
        </details>
      </section>

      <section>
        <h2>GitLab.com</h2>
        {view.connections.some((c) => c.kind === 'gitlab') && (
          <form action={remove} className="row">
            <span className="status">Bağlı: {(view.connections.find((c) => c.kind === 'gitlab')!.config.projects as string[]).join(', ') || 'seçim bekliyor'}</span>
            <input type="hidden" name="kind" value="gitlab" />
            <button className="secondary">Bağlantıyı kaldır</button>
          </form>
        )}
        <OneClick kind="gitlab" name="GitLab" connection={view.connections.find((c) => c.kind === 'gitlab')} />
        <details>
          <summary>Elle anahtar girerek bağla</summary>
          <form action={addGitlab}>
            <label>Erişim anahtarı (api kapsamlı)<input name="token" type="password" required autoComplete="off" /></label>
            <label>Projeler (grup/proje, virgülle)<input name="projects" type="text" required autoComplete="off" /></label>
            <button>Bağla</button>
          </form>
        </details>
      </section>

      <section>
        <h2>Dış bağlantılar (MCP)</h2>
        <p>Yeni eklenen araçlar, sen istediğinde onay sormadan çalışır. Veri yazan ya da silen araçları “onay istesin” yap.</p>
        {view.mcpServers.map((server) => (
          <div key={server.id}>
            <form action={saveMcp}>
              <p><b>{server.name}</b> ({server.host})</p>
              <input type="hidden" name="id" value={server.id} />
              {server.tools.map((t) => (
                <label key={t.name}>
                  {t.name}
                  <select name={`mode:${t.name}`} defaultValue={modeOf(t)} key={modeOf(t)}>
                    <option value="auto">Doğrudan çalışsın</option>
                    <option value="ask">Onay istesin</option>
                    <option value="off">Kapalı</option>
                  </select>
                </label>
              ))}
              <button>Kaydet</button>
            </form>
            <form action={dropMcp}>
              <input type="hidden" name="id" value={server.id} />
              <button className="secondary">{server.name} bağlantısını kaldır</button>
            </form>
          </div>
        ))}
        <div className="grid">
          {PRESETS.filter(([name]) => !view.mcpServers.some((s) => s.name === name)).map(([name, url]) => (
            <form key={name} action={addMcp}>
              <input type="hidden" name="name" value={name} />
              <input type="hidden" name="url" value={url} />
              <button>{name} bağla</button>
            </form>
          ))}
        </div>
        <form action={addMcp}>
          <label>Ad<input name="name" required maxLength={40} autoComplete="off" /></label>
          <label>Sunucu adresi (https)<input name="url" type="url" required autoComplete="off" /></label>
          <label>Erişim anahtarı (boş bırakırsan izin sayfası açılır)<input name="token" type="password" autoComplete="off" /></label>
          <button>Ekle</button>
        </form>
      </section>

      <section className="team">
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

      <section className="danger">
        <h2>Verileri sil</h2>
        <p className="muted">
          Ekibinin anahtarları, konuşma geçmişi ve ayarları kalıcı olarak silinir. Geri alınamaz. <a href="/gizlilik">Gizlilik</a>
        </p>
        <form action={removeTeam}>
          <label>Onaylamak için SİL yaz<input name="onay" autoComplete="off" required /></label>
          <button>Tüm verilerimizi sil</button>
        </form>
      </section>
    </>
  );
}
