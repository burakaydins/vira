import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * Kullanıcının verdiği adrese istek: yalnız HTTPS ve genel IP. Denetim bağlantının kurulduğu
 * DNS çözümlemesinde yapılır (sonradan adres değiştirme işe yaramaz). Yönlendirme izlenmez.
 */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  // IPv4'e eşlenmiş adresler (::ffff:…) IPv4 kurallarıyla denetlenir.
  if (family === 6 && /^::ffff:/i.test(address)) return false;
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export type SafeResponse = { status: number; headers: Record<string, string>; text: string };

const MAX_BYTES = 1_000_000;

export async function safeRequest(
  target: string,
  init: { method?: string; headers: Record<string, string>; body?: string; until?: (text: string) => boolean; timeoutMs?: number },
): Promise<SafeResponse> {
  const url = new URL(target);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('yalnız https adresi');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw new Error('özel ağ adresi');

  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: init.method ?? 'POST',
        headers: init.headers,
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
        lookup: (name, options, done) =>
          dnsLookup(name, { ...options, all: true }, (err, found) => {
            if (err) return done(err, '', 4);
            const list = found as { address: string; family: number }[];
            if (!list.length || !list.every((a) => isPublicAddress(a.address)))
              return done(new Error('özel ağ adresi'), '', 4);
            if ((options as { all?: boolean }).all) return (done as any)(null, list);
            done(null, list[0].address, list[0].family);
          }),
      },
      (res) => {
        let text = '';
        const finish = () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers as Record<string, string>, text });
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
          if (text.length > MAX_BYTES) return req.destroy(new Error('yanıt çok büyük'));
          // Akış yanıtı açık kalabilir: beklenen mesaj gelince kapatılır.
          if (init.until?.(text)) {
            finish();
            res.destroy();
          }
        });
        res.on('end', finish);
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}
