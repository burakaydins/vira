import { enqueue } from '../queue';

export type MessagePayload = {
  channel: string;
  /** Özel mesajda konu dışı yazışmada yoktur. */
  threadTs?: string;
  ts: string;
  user: string;
  text: string;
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
};

export async function handleEvent(teamId: string, eventId: string, ev: SlackEvent): Promise<void> {
  const mention = ev.type === 'app_mention';
  const dm = ev.type === 'message' && ev.channel_type === 'im';
  if (!mention && !dm) return;
  if (ev.bot_id || (ev.subtype && ev.subtype !== 'file_share')) return;
  if (!ev.channel || !ev.user || !ev.ts) return;

  const payload: MessagePayload = {
    channel: ev.channel,
    threadTs: ev.thread_ts ?? (dm ? undefined : ev.ts),
    ts: ev.ts,
    user: ev.user,
    text: (ev.text ?? '').replace(/^\s*<@[A-Z0-9]+>\s*/, '').trim(),
  };
  await enqueue({
    teamId,
    threadKey: payload.threadTs ? `${payload.channel}:${payload.threadTs}` : payload.channel,
    dedupeKey: eventId,
    kind: 'message',
    payload,
  });
}
