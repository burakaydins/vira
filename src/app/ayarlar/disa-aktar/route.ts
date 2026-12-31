import { adminForToken, exportData } from '../../../lib/teams';

export async function GET(req: Request) {
  const token = /(?:^|;\s*)vira_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1];
  const admin = await adminForToken(token ?? '');
  if (!admin) return new Response(null, { status: 302, headers: { location: `${process.env.PUBLIC_URL}/giris` } });
  return new Response(JSON.stringify(await exportData(admin), null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="vira-verileri.json"',
      'cache-control': 'no-store',
    },
  });
}
