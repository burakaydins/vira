import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { teams } from '../../db/schema';
import { open } from '../crypto';

export class SlackError extends Error {
  constructor(message: string, readonly retryAfter = 0) {
    super(message);
  }
}

export type ThreadMessage = { ts: string; user?: string; bot_id?: string; text?: string };

export type SlackApi = {
  /** `threadTs` yoksa ana akışa yazar. */
  post(channel: string, threadTs: string | undefined, text: string, blocks?: unknown[]): Promise<void>;
  react(channel: string, ts: string, name: string): Promise<void>;
  unreact(channel: string, ts: string, name: string): Promise<void>;
  /** Konudaki mesajlar, eskiden yeniye. */
  replies(channel: string, threadTs: string): Promise<ThreadMessage[]>;
};

/** Modelden ya da dış veriden gelen metin kanala toplu bildirim atamasın. */
export const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function slack(teamId: string): SlackApi {
  async function call(method: string, body: object, query = false): Promise<any> {
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
    if (!team) throw new Error('ekip yok');
    // Okuma yöntemleri JSON gövde kabul etmez.
    const url = `https://slack.com/api/${method}${query ? `?${new URLSearchParams(body as Record<string, string>)}` : ''}`;
    const res = await fetch(url, {
      method: query ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${open(team.botToken, `team:${teamId}:bot`)}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: query ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    if (!res.ok) throw new SlackError(`slack ${method}: ${res.status}`, retryAfter);
    const json = (await res.json()) as { ok: boolean; error?: string; messages?: ThreadMessage[] };
    if (!json.ok) throw new SlackError(`slack ${method}: ${json.error}`, retryAfter);
    return json;
  }
  return {
    post: (channel, thread_ts, text, blocks) =>
      call('chat.postMessage', { channel, thread_ts, text: escape(text).slice(0, 39_000), blocks, unfurl_links: false, unfurl_media: false }),
    react: (channel, timestamp, name) => call('reactions.add', { channel, timestamp, name }),
    unreact: (channel, timestamp, name) => call('reactions.remove', { channel, timestamp, name }),
    replies: async (channel, ts) =>
      (await call('conversations.replies', { channel, ts, limit: '100' }, true)).messages ?? [],
  };
}
