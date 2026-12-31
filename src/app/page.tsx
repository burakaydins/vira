export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ silindi?: string }> }) {
  const { silindi } = await searchParams;
  return (
    <>
      <h1>Vira’yı Slack alanına ekle</h1>
      {silindi && (
        <p className="note" role="status">
          Ekibinin verileri silindi. Vira’yı Slack’ten de kaldırabilirsin.
        </p>
      )}
      <p>Ekipler için Slack asistanı. Sohbet eder, GitHub’da ve ekip araçlarında iş yapar; dışarıya yazan her işi önce sorar.</p>
      <p><a className="btn" href="/slack/install">Slack’e ekle</a></p>
      <p className="muted">Bu kurulum tek bir Slack alanına hizmet eder.</p>
      <p><a href="/gizlilik">Gizlilik</a></p>
    </>
  );
}
