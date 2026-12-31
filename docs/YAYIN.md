# Vira'yı kendi sunucuna kurmak

Her ekip Vira'yı kendisi kurar: kendi sunucusu, kendi Slack uygulaması, kendi yapay zekâ anahtarı.
Bir kurulum tek bir Slack çalışma alanına hizmet eder. Slack uygulamasının herkese açık dağıtımını
(**Public Distribution**) kapalı bırak.

Slack uygulaması ve `.env` adımları [README](../README.md)'de.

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

## 2. GitHub'ı bağlamak (isteğe bağlı)
Kendi GitHub App'ini oluştur (adımlar README'de). **Where can this GitHub App be installed?** →
**Only on this account** kalsın; callback URL `https://alanadin.com/github/callback`.

App Store Connect için ek iş yok: her ekip ayar sayfasında kendi anahtarını girer.

## Kullanmadan önce
- `/gizlilik` sayfasını oku; hukuki metin değildir, ülkene göre (ör. KVKK) kontrol ettir.
