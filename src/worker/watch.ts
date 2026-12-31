import { addNote } from '../lib/agent/history';
import { finish, release, type Job } from '../lib/queue';
import type { SlackApi } from '../lib/slack/api';
import { repoAccess } from '../lib/tools/github-repo';

type Watch = { repo: string; sha: string; number: number; channel: string; threadTs?: string; since: number };

const GIVE_UP = 2 * 3600_000;
const NO_CHECKS = 10 * 60_000;

/** Açılan PR'ın derleme/test sonucunu bekler; bitince konuya yazar. */
export async function watchChecks(job: Job, deps: { slack: (teamId: string) => SlackApi }): Promise<void> {
  const w = job.payload as Watch;
  const access = await repoAccess(job.teamId);
  if (!access) return finish(job.id, 'done');
  const age = Date.now() - w.since;
  let runs: any[];
  try {
    ({ check_runs: runs } = await (await access.client()).get(
      `/repos/${await access.allowed(w.repo)}/commits/${w.sha}/check-runs?per_page=100`,
    ));
  } catch {
    return age > GIVE_UP ? finish(job.id, 'failed') : release(job.id, 120);
  }
  const running = runs.filter((r) => r.status !== 'completed');
  if (age <= GIVE_UP) {
    if (!runs.length) return age > NO_CHECKS ? finish(job.id, 'done') : release(job.id, 60);
    if (running.length) return release(job.id, 60);
  }
  const bad = runs.filter((r) => r.conclusion && !['success', 'neutral', 'skipped'].includes(r.conclusion));
  const text = running.length
    ? `PR #${w.number}: derleme iki saattir sürüyor, izlemeyi bıraktım.`
    : bad.length
      ? `PR #${w.number}: derleme/test başarısız (${bad.map((r) => r.name).join(', ')}).`
      : `PR #${w.number}: derleme ve testler geçti.`;
  await deps.slack(job.teamId).post(w.channel, w.threadTs, text);
  await addNote(job.teamId, w.threadTs ? `${w.channel}:${w.threadTs}` : w.channel, text);
  await finish(job.id, 'done');
}
