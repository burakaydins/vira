# Vira

Ekipler için Slack asistanı. Sohbet eder, GitHub'da ve ekip araçlarında iş yapar; dışarıya
GitHub'da ve ekip araçlarında yazan her işi **Onayla / Vazgeç** düğmesiyle sorar. iOS ekipleri için App Store Connect desteği de vardır.

Kendi sunucunda çalışır: her ekip kendi Slack uygulamasını ve yapay zekâ anahtarını (Claude ya da
Gemini ya da OpenAI uyumlu bir API) getirir. Bir kurulum tek bir Slack çalışma alanına hizmet eder. Lisans: [MIT](LICENSE).

<img src="assets/vira.png" alt="Vira" width="160">

## Neler yapar
- Slack'te kanalda etiketlenince ya da özelden sohbet eder, konunun geçmişini hatırlar.
- GitHub'da kod ve issue okur; onayla issue açar, `vira/…` dalına commit atar, PR açar ve birleştirir.
- iOS ekipleri için: App Store Connect'te sürüm, TestFlight, yorum ve çökme bilgilerini okur.
- Jira, Trello, GitLab ve MCP sunucularına (Linear, Notion, Sentry …) bağlanır.
- "Yarın 9'da hatırlat", "her sabah açık işleri özetle" gibi zamanlı görevler çalıştırır.

Örnek (temsili):

> **Sen:** @Vira giriş ekranındaki çökme için issue aç<br>
> **Vira:** *Onayın gerekiyor* — depo, başlık ve metin kartta gösterilir · **[Onayla] [Vazgeç]**<br>
> **Vira:** Issue açıldı: …

| Ayarlar | Bağlantılar |
| --- | --- |
| ![Yapay zekâ ayarları](docs/img/ayarlar.png) | ![GitLab ve MCP bağlantıları](docs/img/baglantilar.png) |

Görüntüler uydurma örnek verilerle alınmıştır.

## Nasıl çalışır
```mermaid
flowchart LR
  S[Slack] -->|imzalı olay| W[web · Next.js]
  W -->|iş kuyruğu| P[(PostgreSQL)]
  P --> K[worker]
  K <--> M[Claude / Gemini / OpenAI uyumlu]
  K -->|okuma| D[GitHub · App Store · Jira · Trello · GitLab · MCP]
  K -->|yazma isteği| O{Onay kartı}
  O -->|Onayla| P
```

TypeScript, Next.js, PostgreSQL (drizzle), Docker Compose. Testler: Vitest.

## Güvenlik kararları
- **Yerleşik araçlar onaysız yazmaz.** Kartı yalnız isteyen kişi onaylayabilir, kart 24 saat geçerlidir ve iş en çok bir kez çalışır. Sonucu belirsiz kalan iş yeniden denenmez.
- **Sırlar şifreli.** Anahtar ve token'lar AES-256-GCM ile, ait oldukları satıra bağlı olarak saklanır.
- **Dış veri talimat sayılmaz.** Kod, yorum ve issue metinleri modele veri olarak işaretlenir. Bu tek başına garanti değildir; asıl koruma onay kartıdır.
- **Dış (MCP) araçlar varsayılan olarak onaysız çalışır.** Yönetici her aracı "onay istesin" ya da "kapalı" yapabilir. Onaysız çalışan bir araç, okunan bir metne gizlenmiş talimatla da tetiklenebilir; veri silen ya da yazan araçları onaya al. Her çağrı kullanım listesine yazılır.
- **Kullanıcının verdiği adresler** yalnız HTTPS ve genel IP'ye gider (SSRF koruması), yönlendirme izlenmez.
- **Slack istekleri** imza ve zaman damgasıyla doğrulanır.
- **Her sorgu ekibe göre filtrelenir.** Kişisel okuma listeleri yalnız sahibine ve özel mesajda açılır.

## Gerekenler
- Docker
- Herkese açık bir HTTPS adresi (denemede tünel, ör. `cloudflared tunnel --url http://localhost:3000`)
- Slack çalışma alanı ve Claude, Gemini ya da OpenAI uyumlu bir API anahtarı
- İstersen: GitHub App ve App Store Connect API anahtarı (Apple Developer üyeliği gerekir)

## Kurulum
1. `.env.example` dosyasını `.env` yap. `ENCRYPTION_KEY` için `openssl rand -base64 32`,
   `PUBLIC_URL` için HTTPS adresin (sonunda `/` olmadan).
2. https://api.slack.com/apps → **Create New App → From a manifest**: `src/lib/slack/manifest.json`
   içeriğini yapıştır, `ADRESIN` yerine adresini yaz. İkon olarak `assets/vira.png` yükle.
3. **Basic Information** sayfasındaki Client ID, Client Secret ve Signing Secret'ı `.env`'e koy.
4. `docker compose up -d --build`
5. `https://ADRESIN/slack/install` adresinden Vira'yı ekle. İlk kuran yönetici olur ve ayar sayfası açılır.
6. Ayar sayfasında sağlayıcıyı seçip API anahtarını gir. **OpenAI uyumlu API** için adresi (ör. `https://openrouter.ai/api/v1`), model adını ve fiyatları da yaz; yerel model sunucusunun adresi `.env` dosyasındaki `OPENAI_COMPATIBLE_BASE_URL`'e yazılır. Modelin araç çağırmayı desteklemesi gerekir. Sonra Slack'ten `@Vira merhaba` yaz.

Ayar sayfasına yeniden girmek için Vira'ya özelden `ayarlar` yaz.

### GitHub (isteğe bağlı)
En kolayı: ayar sayfasında **GitHub’ı bağla** → uygulama tek düğmeyle oluşur, anahtar kopyalanmaz
(kişisel hesap için). Elle kurmak istersen:

GitHub → Settings → Developer settings → **New GitHub App**:
- Callback URL: `https://ADRESIN/github/callback`
- **Request user authorization (OAuth) during installation** işaretli
- Webhook kapalı
- Repository permissions: Contents *Read-only*, Issues *Read and write*, Metadata *Read-only*
- Organization permissions: Members *Read-only* (bağlayanın kurum yöneticisi olduğu bununla denetlenir)

Bağlayan kişi GitHub hesabının sahibi ya da kurum yöneticisi olmalı.

App ID, slug (adres çubuğundaki ad), Client ID, Client Secret ve private key'i `.env`'e koy,
`docker compose up -d` ile yeniden başlat, ayar sayfasından **GitHub'ı bağla**.

### App Store Connect (isteğe bağlı)
App Store Connect → Users and Access → Integrations'tan bir API anahtarı oluştur; Issuer ID,
Key ID ve `.p8` içeriğini ayar sayfasına gir. Yorum cevaplayabilecek üyeleri aynı sayfada seç.

## Bilmen gerekenler
- **Maliyet:** her mesaj ekibin Claude hesabından harcanır. Sayfadaki tutar, girdiğin fiyatlarla
  yapılan bir tahmindir; asıl fatura sağlayıcının panelindedir. Sınır her çağrıdan önce denetlenir,
  son çağrı sınırı biraz aşabilir.
- **Veri:** mesajlar, okunan kod, yorumlar ve çökme kayıtları seçtiğin sağlayıcıya (Anthropic, Google ya da
  yazdığın uyumlu sunucu) gönderilir. Varsayılan Claude modeli 30 günlük veri saklama ister; Gemini'nin ücretsiz
  katmanında veriler ürün geliştirmede kullanılabilir. Konuşma geçmişi veritabanında tutulur.
- Şirket dışıyla paylaşılan (Slack Connect) kanallarda çalışmaz.
- Kanalda yalnız etiketlenince okur; konunun etiketlenmeyen mesajlarını görmez.
- `ENCRYPTION_KEY` kaybolursa kayıtlı anahtarlar açılamaz.

Sürekli açık bir sunucuya kurmak için: [docs/YAYIN.md](docs/YAYIN.md).

## Tek tıkla bağlanma

Ayar sayfasındaki düğmeye basılır, hizmetin sayfasında izin verilir; anahtar kopyalanmaz.

**Linear, Notion, Sentry** (MCP): hiçbir ön hazırlık gerekmez.

Diğerleri için sunucuyu kuran kişi **bir kez** uygulama kaydı açıp değerleri `.env` dosyasına yazar. `ADRES`, `PUBLIC_URL` değeridir.

| Hizmet | Kayıt yeri | Kayıtta girilecek | `.env` |
| --- | --- | --- | --- |
| Trello | trello.com/power-ups/admin → uygulama → Trello Auth | İzin verilen kaynaklar: `ADRES` | `TRELLO_API_KEY` |
| GitLab | gitlab.com/-/user_settings/applications | Yönlendirme: `ADRES/baglanti/gitlab/geri`, kapsam `api` | `GITLAB_CLIENT_ID`, `GITLAB_CLIENT_SECRET` |
| Jira | developer.atlassian.com/console/myapps → OAuth 2.0 (3LO) | Geri dönüş: `ADRES/baglanti/jira/geri`; izinler `read:jira-work`, `write:jira-work` | `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET` |
| Raindrop | app.raindrop.io/settings/integrations | Yönlendirme: `ADRES/baglan/raindrop/geri` | `RAINDROP_CLIENT_ID`, `RAINDROP_CLIENT_SECRET` |

Bağlandıktan sonra ayar sayfasında hangi pano ya da projelerin açılacağını seçip kaydet; seçilmeden Vira hiçbirine dokunmaz. Trello izni süresizdir, Trello hesap ayarlarından geri alınabilir.

Feedbin ve App Store Connect tek tıkla bağlanmayı desteklemez; bilgileri elle girilir.

## Kod yazdırma

Vira yalnız `vira/…` dallarına yazar, kod çalıştırmaz, CI ve derleme dosyalarına dokunmaz; her commit, PR ve birleştirme onayla olur.

1. Her kişi Vira'ya özelden `github bağla` yazar, bağlantıdan yetki verir ve sayfadaki kodu geri yazar. Kendi yazma yetkisi olmayan depoda değişiklik yaptıramaz.
2. Daha önce kurulmuş GitHub uygulamasında izinleri yükselt: **Contents** ve **Pull requests**: okuma-yazma, **Checks**: okuma. Ardından kurulumdaki izin isteğini kabul et.

## Diğer özellikler

- **MCP:** https adresli sunucular eklenir. Araçlar, istendiğinde onay sormadan çalışır; yönetici her
  biri için "doğrudan çalışsın", "onay istesin" ya da "kapalı" seçer. Aynı kural Linear, Notion ve
  Sentry için de geçerlidir.
- **Web araması:** ekibin yapay zekâ anahtarıyla yapılır (yalnız Claude ve Gemini).
- **Zamanlı görevler:** "yarın 9'da hatırlat", "her sabah açık işleri özetle". Saat dilimi `TIMEZONE_OFFSET` (varsayılan `+03:00`).
- **Okuma listeleri:** özelden `okuma bağla` (Feedbin, Raindrop); silmek için `okuma kaldır`.
- İsteğe bağlı `SLACK_TEAM_ID`: yalnız o Slack alanı kurulabilir.
- Slack uygulamasında `channels:history` ve `groups:history` izinleri konudaki önceki mesajları okumak içindir; eski kurulumda uygulamayı yeniden kurman gerekir.

## Geliştirme
```bash
docker compose up -d postgres
```
```bash
npm install && npm run db:migrate
```
```bash
npm run dev
```
```bash
npm run worker
```
```bash
npm test && npm run typecheck
```
Testler `vira_test` veritabanını silip kurar.

