# Vira

iOS ekipleri için Slack asistanı. Sohbet eder, GitHub ve App Store Connect'i kullanır; dışarıya
yazan her işi Onayla / Vazgeç düğmesiyle sorar.

Kendi sunucunda çalışır: her ekip kendi Slack uygulamasını ve yapay zekâ anahtarını (Claude ya da
Gemini) getirir. Bir kurulum tek bir Slack çalışma alanına hizmet eder. Lisans: [MIT](LICENSE).

![Vira](assets/vira.png)

## Gerekenler
- Docker
- Herkese açık bir HTTPS adresi (denemede tünel, ör. `cloudflared tunnel --url http://localhost:3000`)
- Slack çalışma alanı ve Claude ya da Gemini API anahtarı
- İstersen: GitHub App ve App Store Connect API anahtarı (Apple Developer üyeliği gerekir)

## Kurulum
1. `.env.example` dosyasını `.env` yap. `ENCRYPTION_KEY` için `openssl rand -base64 32`,
   `PUBLIC_URL` için HTTPS adresin (sonunda `/` olmadan).
2. https://api.slack.com/apps → **Create New App → From a manifest**: `src/lib/slack/manifest.json`
   içeriğini yapıştır, `ADRESIN` yerine adresini yaz. İkon olarak `assets/vira.png` yükle.
3. **Basic Information** sayfasındaki Client ID, Client Secret ve Signing Secret'ı `.env`'e koy.
4. `docker compose up -d --build`
5. `https://ADRESIN/slack/install` adresinden Vira'yı ekle. İlk kuran yönetici olur ve ayar sayfası açılır.
6. Ayar sayfasında sağlayıcıyı (Claude ya da Gemini) seçip API anahtarını gir. Sonra Slack'ten `@Vira merhaba` yaz.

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
  yapılan bir tahmindir; asıl fatura Claude Console'dadır. Sınır her çağrıdan önce denetlenir,
  son çağrı sınırı biraz aşabilir.
- **Veri:** mesajlar, okunan kod, yorumlar ve çökme kayıtları seçtiğin sağlayıcıya (Anthropic ya da
  Google) gönderilir. Varsayılan Claude modeli 30 günlük veri saklama ister; Gemini'nin ücretsiz
  katmanında veriler ürün geliştirmede kullanılabilir. Konuşma geçmişi veritabanında tutulur.
- Şirket dışıyla paylaşılan (Slack Connect) kanallarda çalışmaz.
- Kanalda yalnız etiketlenince okur; konunun etiketlenmeyen mesajlarını görmez.
- `ENCRYPTION_KEY` kaybolursa kayıtlı anahtarlar açılamaz.

Sürekli açık bir sunucuya kurmak için: [docs/YAYIN.md](docs/YAYIN.md).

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

Bu akışlar sahte yanıtlarla test edildi; gerçek hesaplarla henüz uçtan uca denenmedi.

## Kod yazdırma

Vira yalnız `vira/…` dallarına yazar, kod çalıştırmaz, CI ve derleme dosyalarına dokunmaz; her commit, PR ve birleştirme onayla olur.

1. Her kişi Vira'ya özelden `github bağla` yazar, bağlantıdan yetki verir ve sayfadaki kodu geri yazar. Kendi yazma yetkisi olmayan depoda değişiklik yaptıramaz.
2. Daha önce kurulmuş GitHub uygulamasında izinleri yükselt: **Contents** ve **Pull requests**: okuma-yazma, **Checks**: okuma. Ardından kurulumdaki izin isteğini kabul et.

## Diğer özellikler

- **Jira, Trello, GitLab.com:** ayar sayfasından anahtar ve izin verilen proje/pano adlarıyla bağlanır.
- **MCP:** https adresli sunucular eklenir; araçları, yönetici "yalnız okur" demedikçe onay ister.
- **Web araması:** ekibin yapay zekâ anahtarıyla yapılır.
- **Zamanlı görevler:** "yarın 9'da hatırlat", "her sabah açık işleri özetle". Saat dilimi `TIMEZONE_OFFSET` (varsayılan `+03:00`).
- **Okuma listeleri:** özelden `okuma bağla` (Feedbin, Raindrop); silmek için `okuma kaldır`.
- İsteğe bağlı `SLACK_TEAM_ID`: yalnız o Slack alanı kurulabilir.
- Slack uygulamasında `channels:history` ve `groups:history` izinleri konudaki önceki mesajları okumak içindir; eski kurulumda uygulamayı yeniden kurman gerekir.
