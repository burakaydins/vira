export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vira · Gizlilik' };

export default function Privacy() {
  const contact = process.env.CONTACT_EMAIL;
  return (
    <>
      <h1>Gizlilik</h1>
      <h2>Ne saklanır</h2>
      <ul>
        <li>Slack çalışma alanının kimliği ve adı, üye kimlikleri ve yetkileri.</li>
        <li>Vira’yı etiketlediğin ya da ona yazdığın mesajlar ve cevapları (konuşma geçmişi).</li>
        <li>Vira bir konuda etiketlendiğinde o konudaki son mesajlar (cevabın parçası olarak).</li>
        <li>Vira’nın senin isteğinle okuduğu kod, issue, yorum ve çökme kayıtları (geçmişin parçası olarak).</li>
        <li>Slack, yapay zekâ, GitHub, App Store Connect, Jira, Trello ve GitLab anahtarları; şifrelenmiş olarak.</li>
        <li>Tahmini harcama kayıtları.</li>
        <li>Kurduğun hatırlatmalar; bağlarsan kendi Feedbin/Raindrop bilgilerin (şifrelenmiş) ve GitHub kullanıcı adın.</li>
      </ul>
      <h2>Kime gönderilir</h2>
      <p>
        Cevap üretmek için mesajlar ve okunan içerik, ekibinin seçtiği yapay zekâ sağlayıcısına (Anthropic, Google ya da yöneticinin yazdığı OpenAI uyumlu sunucu)
        ekibinin kendi anahtarıyla gönderilir. Saklama ve kullanım o sağlayıcının koşullarına bağlıdır. Gemini’nin
        ücretsiz katmanında gönderilen veriler Google tarafından ürün geliştirmede kullanılabilir.
      </p>
      <p>Onayladığın işler GitHub, GitLab, Jira, Trello ya da App Store Connect’e gönderilir. “Doğrudan çalışsın” seçili dış araçlar, istediğinde onay sormadan çalışır. Yöneticinin eklediği dış (MCP) bağlantılara, o araç çağrılırken gereken bilgiler gönderilir. Web araması istendiğinde arama metni yapay zekâ sağlayıcısına gider. Veriler satılmaz, reklam için kullanılmaz.</p>
      <h2>Ne kadar saklanır</h2>
      <ul>
        <li>Mesaj kuyruğu ve onay kayıtları 30 gün sonra silinir.</li>
        <li>Konuşma geçmişi, anahtarlar ve ayarlar sen silene kadar kalır.</li>
      </ul>
      <h2>Silme</h2>
      <p>
        Yönetici, ayar sayfasındaki “Tüm verilerimizi sil” ile ya da Vira’yı Slack’ten kaldırarak ekibin verisini siler.
        Sunucu yedekleri varsa oradan silinmesi daha uzun sürebilir.
      </p>
      {contact && <p>Sorular için: <a href={`mailto:${contact}`}>{contact}</a></p>}
    </>
  );
}
