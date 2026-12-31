import { enqueue, finish, type Job } from '../lib/queue';
import { addReminder, type Reminder } from '../lib/schedule';
import type { SlackApi } from '../lib/slack/api';

export async function remind(job: Job, deps: { slack: (teamId: string) => SlackApi }): Promise<void> {
  const r = job.payload as Reminder;
  if (r.run) {
    // İstek, kişinin o anki yetkileriyle olağan bir mesaj gibi işlenir.
    await enqueue({
      teamId: job.teamId,
      threadKey: r.threadTs ? `${r.channel}:${r.threadTs}` : r.channel,
      dedupeKey: `scheduled:${job.id}`,
      kind: 'message',
      payload: { channel: r.channel, threadTs: r.threadTs, ts: '0', user: r.userId, text: r.text },
    });
  } else {
    await deps.slack(job.teamId).post(r.channel, r.threadTs, `⏰ ${r.text}`);
  }
  if (r.daily) {
    let at = r.at + 86_400_000;
    while (at < Date.now()) at += 86_400_000;
    await addReminder(job.teamId, { ...r, at });
  }
  await finish(job.id, 'done');
}
