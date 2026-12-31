import { enqueue } from '../queue';

export type MessagePayload = {
  channel: string;
  /** Özel mesajda konu dışı yazışmada yoktur. */
  threadTs?: string;
  ts: string;
  user: string;
  text: string;
  /** Şirket dışıyla paylaşılan kanal ya da başka şirketten kişi. */
  external?: boolean;
};

type SlackEvent = {
  type?: string;
  channel_type?: string;
  subtype?: string;
  bot_id?: string;
  channel?: string;
  user?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  user_team?: string;
};

const decode = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

export async function handleEvent(
  teamId: string,
  eventId: string,
  ev: SlackEvent,
  sharedChannel = false,
): Promise<void> {
  const mention = ev.type === 'app_mention';
  const dm = ev.type === 'message' && ev.channel_type === 'im';
  if (!mention && !dm) return;
  if (ev.bot_id || (ev.subtype && !['file_share', 'thread_broadcast'].includes(ev.subtype))) return;
  if (!ev.channel || !ev.user || !ev.ts) return;

  const payload: MessagePayload = {
    channel: ev.channel,
    threadTs: ev.thread_ts ?? (dm ? undefined : ev.ts),
    ts: ev.ts,
    user: ev.user,
    text: decode((ev.text ?? '').replace(/^\s*<@[A-Z0-9]+>\s*/, '')).trim(),
    ...(sharedChannel || (ev.user_team && ev.user_team !== teamId) ? { external: true } : {}),
  };
  await enqueue({
    teamId,
    threadKey: payload.threadTs ? `${payload.channel}:${payload.threadTs}` : payload.channel,
    dedupeKey: eventId,
    kind: 'message',
    payload,
  });
}
