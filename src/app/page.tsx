export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ silindi?: string }> }) {
  const { silindi } = await searchParams;
  return (
    <>
      <h1>Vira</h1>
      {silindi && (
        <p className="note" role="status">
          Ekibinin verileri silindi. Vira’yı Slack’ten de kaldırabilirsin.
        </p>
      )}
      <p>iOS ekipleri için Slack asistanı. Sohbet eder, GitHub ve App Store Connect’i kullanır; dışarıya yazan her işi önce sorar.</p>
      <p><a href="/slack/install">Slack’e ekle</a></p>
      <p className="muted">Bu kurulum tek bir Slack alanına hizmet eder.</p>
      <p><a href="/gizlilik">Gizlilik</a></p>
    </>
  );
}
