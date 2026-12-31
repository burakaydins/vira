import type Anthropic from '@anthropic-ai/sdk';
import { execute, propose } from '../lib/actions';
import type { ToolProvider } from '../lib/agent/tool';
import { runTurn } from '../lib/agent/turn';
import { BadKeyError, BudgetError, NoKeyError, type ModelRequest } from '../lib/ai/model';
import { finish, type Job } from '../lib/queue';
import type { SlackApi } from '../lib/slack/api';
import type { MessagePayload } from '../lib/slack/events';
import { createLoginLink, isAdmin } from '../lib/teams';
import { toolsFor } from '../lib/tools';

export type Deps = {
  slack: (teamId: string) => SlackApi;
  call: (teamId: string, req: ModelRequest) => Promise<Anthropic.Beta.BetaMessage>;
  providers?: ToolProvider[];
};

const FAILED = 'Yanıtlayamadım. Biraz sonra tekrar dener misin?';

function explain(e: unknown): string {
  if (e instanceof NoKeyError)
    return 'Yapay zekâ anahtarı bağlı değil. Yönetici bana özelden "ayarlar" yazıp bağlayabilir.';
  if (e instanceof BadKeyError) return 'Anahtar geçersiz. Yöneticinin ayarlardan yenilemesi gerekiyor.';
  if (e instanceof BudgetError) return 'Bu ayın harcama sınırı doldu. Yönetici ayarlardan yükseltebilir.';
  return FAILED;
}

async function handleMessage(job: Job, deps: Deps): Promise<'done' | 'failed'> {
  const p = job.payload as MessagePayload;
  const api = deps.slack(job.teamId);
  const say = (text: string) => api.post(p.channel, p.threadTs, text);

  if (job.attempts > 3) {
    await say(FAILED);
    return 'failed';
  }
  // Özel mesaj kanalları "D" ile başlar.
  if (p.channel.startsWith('D') && p.text.toLocaleLowerCase('tr') === 'ayarlar') {
    await say(
      (await isAdmin(job.teamId, p.user))
        ? `Ayarlar (15 dakika, tek kullanım): ${await createLoginLink(job.teamId, p.user)}`
        : 'Ayarları yalnız yöneticiler açabilir.',
    );
    return 'done';
  }

  await api.react(p.channel, p.ts, 'eyes').catch(() => {});
  try {
    const ctx = { teamId: job.teamId, userId: p.user, threadKey: job.threadKey };
    const reply = await runTurn(ctx, p.text, {
      call: (req) => deps.call(job.teamId, req),
      tools: await toolsFor(ctx, deps.providers),
      propose: (tool, input) => propose(ctx, tool, input, api),
    });
    await say(reply);
    return 'done';
  } catch (e) {
    console.error('tur hatası', job.id, e instanceof Error ? e.name : 'bilinmiyor');
    await say(explain(e));
    return 'failed';
  } finally {
    await api.unreact(p.channel, p.ts, 'eyes').catch(() => {});
  }
}

export async function handleJob(job: Job, deps: Deps): Promise<void> {
  let status: 'done' | 'failed' = 'failed';
  try {
    if (job.kind === 'action') {
      await execute((job.payload as { actionId: string }).actionId, job.teamId, deps);
      status = 'done';
    } else {
      status = await handleMessage(job, deps);
    }
  } catch (e) {
    console.error('iş hatası', job.id, e instanceof Error ? e.name : 'bilinmiyor');
  }
  await finish(job.id, status);
}
