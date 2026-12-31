import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifySlack(
  secret: string,
  timestamp: string,
  signature: string,
  rawBody: string,
  now = Date.now(),
): boolean {
  if (!secret || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = Buffer.from(
    'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:${rawBody}`).digest('hex'),
  );
  const got = Buffer.from(signature);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** İmzası doğruysa ham gövdeyi döner. */
export async function readSlackBody(req: Request): Promise<string | null> {
  const raw = await req.text();
  const ok = verifySlack(
    process.env.SLACK_SIGNING_SECRET ?? '',
    req.headers.get('x-slack-request-timestamp') ?? '',
    req.headers.get('x-slack-signature') ?? '',
    raw,
  );
  return ok ? raw : null;
}
