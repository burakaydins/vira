# Vira'yı herkese açmak

## 1. Sürekli açık sunucu
Gerekenler: küçük bir Linux sunucu (2 GB bellek önerilir), Docker ve bir alan adı.

1. Alan adının A kaydını sunucunun IP adresine yönlendir. 80 ve 443 portları açık olsun.
2. Kodu sunucuya kopyala, `.env.example` dosyasını `.env` yap ve doldur:
   - `PUBLIC_URL=https://alanadin.com`, `DOMAIN=alanadin.com`
   - `ENCRYPTION_KEY`: `openssl rand -base64 32`. Kaybolursa kayıtlı anahtarlar açılamaz; ayrıca sakla.
   - `POSTGRES_PASSWORD`: ilk çalıştırmadan önce belirle (`openssl rand -hex 24`).
   - `CONTACT_EMAIL`: gizlilik sayfasında görünür.
3. Çalıştır:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```
4. Yedek (günlük çalıştır, dosyayı sunucu dışında sakla):
   ```bash
   docker compose exec -T postgres pg_dump -U vira vira | gzip > vira-$(date +%F).sql.gz
   ```

## 2. Slack'te başka ekiplerin kurabilmesi
1. api.slack.com/apps → Vira. Adres değiştiyse **App Manifest** sayfasında `src/lib/slack/manifest.json`
   içeriğini yeni adresle kaydet.
2. **Manage Distribution** → denetim listesini tamamla → **Activate Public Distribution**.
3. Başka ekipler `https://alanadin.com/slack/install` adresinden kurar. İlk kuran yönetici olur.

Slack Marketplace'te listelenmek ayrı bir başvurudur ve Slack incelemesinden geçer. Kurulum bağlantısı
bunun için beklemez. Başvuru için güncel koşulları Slack'in belgesinden kontrol et; gizlilik sayfası
adresi `https://alanadin.com/gizlilik`. Destek adresi ve kullanım koşulları sayfası ayrıca istenebilir.

## 3. Başkalarının GitHub bağlayabilmesi
GitHub App ayarlarında:
- **Where can this GitHub App be installed?** → **Any account** (ya da sonradan **Make public**).
- Callback URL: `https://alanadin.com/github/callback`
- Organization permissions: Members *Read-only*. Bağlayanın hesap sahibi ya da kurum yöneticisi olduğu
  bununla denetlenir; bu denetim olmadan uygulamayı herkese açma.

App Store Connect için ek iş yok: her ekip ayar sayfasında kendi anahtarını girer.

## Açmadan önce
- Gizlilik sayfasını oku; hukuki metin değildir, ülkene göre (ör. KVKK) kontrol ettir.
- Yapay zekâ parasını her ekip kendi anahtarıyla öder; sunucu ve alan adı sana aittir.
- Gerçek hesaplarla bir ekipte uçtan uca dene.
