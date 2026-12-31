import { ToolError } from '../agent/tool';

/** Dış hizmete JSON isteği. 4xx: hizmet işi yapmadı. 5xx ve ağ hatasında sonuç belli değil. */
export async function jsonRequest(
  service: string,
  url: string,
  headers: Record<string, string>,
  method = 'GET',
  body?: unknown,
): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    // Yönlendirme başka bir adrese anahtarla istek attırmasın.
    redirect: 'error',
  });
  if (res.status >= 400 && res.status < 500) throw new ToolError(`${service} isteği reddetti (${res.status}).`);
  if (!res.ok) throw new Error(`${service} ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}
