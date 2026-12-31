import type Anthropic from '@anthropic-ai/sdk';
import { execute, propose } from '../lib/actions';
import type { ToolProvider } from '../lib/agent/tool';
import { runTurn } from '../lib/agent/turn';
import { BadKeyError, BudgetError, NoKeyError, RateError, type ModelRequest } from '../lib/ai/model';
import { finish, release, stash, type Job } from '../lib/queue';
import { SlackError, type SlackApi } from '../lib/slack/api';
import type { MessagePayload } from '../lib/slack/events';
import { createLoginLink, isAdmin } from '../lib/teams';
import { toolsFor } from '../lib/tools';
import { confirmGithubUser, githubLinkUrl } from '../lib/connect/github-user';
import { watchChecks } from './watch';
import { remind } from './remind';
import { confirmPersonal, forgetPersonal, personalLinkUrl } from '../lib/connect/personal';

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
  if (e instanceof RateError)
    return 'Yapay zekâ servisi şu an yoğun ya da kullanım sınırı doldu. Biraz sonra tekrar dene.';
  return FAILED;
}

type Answer = { reply: string; status: 'done' | 'failed' };
type StoredMessage = MessagePayload & Partial<Answer>;

const MAX_DELIVERY = 8;

/** Konuda Vira'nın son cevabından beri konuşulanlar. Okunamazsa (izin yoksa) boş. */
async function threadContext(api: SlackApi, p: MessagePayload): Promise<string> {
  if (p.channel.startsWith('D') || !p.threadTs || p.threadTs === p.ts) return '';
  try {
    const all = (await api.replies(p.channel, p.threadTs)).filter((m) => Number(m.ts) < Number(p.ts));
    const last = all.map((m) => !!m.bot_id).lastIndexOf(true);
    return all
      .slice(last + 1)
      .slice(-30)
      .map((m) => `<@${m.user ?? '?'}>: ${(m.text ?? '').slice(0, 2000)}`)
      .join('\n');
  } catch {
    return '';
  }
}

async function answer(job: Job, p: MessagePayload, deps: Deps): Promise<Answer> {
  const done = (reply: string): Answer => ({ reply, status: 'done' });
  if (job.attempts > 3) return { reply: FAILED, status: 'failed' };
  if (p.external)
    return done('Şirket dışıyla paylaşılan kanallarda ve dışarıdan gelen kişiler için çalışmıyorum.');
  // Özel mesaj kanalları "D" ile başlar.
  if (p.channel.startsWith('D') && p.text.toLocaleLowerCase('tr') === 'ayarlar') {
    return done(
      (await isAdmin(job.teamId, p.user))
        ? `Ayarlar (15 dakika, tek kullanım): ${await createLoginLink(job.teamId, p.user)}`
        : 'Ayarları yalnız yöneticiler açabilir.',
    );
  }

  if (p.channel.startsWith('D')) {
    const command = p.text.toLocaleLowerCase('tr');
    if (command === 'github bağla') {
      return done(
        `GitHub hesabını bağlamak için (15 dakika): ${await githubLinkUrl(job.teamId, p.user)}\nSayfa sana bir kod gösterecek; onu bana "github 123456" biçiminde yaz.`,
      );
    }
    if (command === 'okuma bağla') {
      return done(
        `Feedbin ve Raindrop hesabını bağlamak için (15 dakika): ${await personalLinkUrl(job.teamId, p.user)}\nSayfa sana bir kod gösterecek; onu bana "okuma 123456" biçiminde yaz.`,
      );
    }
    if (command === 'okuma kaldır') {
      await forgetPersonal(job.teamId, p.user);
      return done('Okuma hesapların silindi.');
    }
    const reading = /^okuma (\d{6})$/.exec(command)?.[1];
    if (reading) {
      const ok = await confirmPersonal(job.teamId, p.user, reading);
      return done(ok ? 'Okuma hesabın bağlandı.' : 'Kod yanlış ya da süresi dolmuş. "okuma bağla" ile yeniden dene.');
    }
    const code = /^github (\d{6})$/.exec(command)?.[1];
    if (code) {
      const login = await confirmGithubUser(job.teamId, p.user, code);
      return done(login ? `GitHub hesabın bağlandı: ${login}` : 'Kod yanlış ya da süresi dolmuş. "github bağla" ile yeniden dene.');
    }
  }

  const api = deps.slack(job.teamId);
  await api.react(p.channel, p.ts, 'eyes').catch(() => {});
  try {
    const ctx = { teamId: job.teamId, userId: p.user, threadKey: job.threadKey, retry: job.attempts > 1 };
    return done(
      await runTurn(ctx, p.text, {
        context: await threadContext(api, p),
        call: (req) => deps.call(job.teamId, req),
        tools: await toolsFor(ctx, deps.providers),
        propose: (tool, input) => propose(ctx, tool, input, api),
      }),
    );
  } catch (e) {
    console.error('tur hatası', job.id, e instanceof Error ? e.name : 'bilinmiyor');
    return { reply: explain(e), status: 'failed' };
  } finally {
    await api.unreact(p.channel, p.ts, 'eyes').catch(() => {});
  }
}

async function handleMessage(job: Job, deps: Deps): Promise<'done' | 'failed'> {
  const p = job.payload as StoredMessage;
  let { reply, status } = p;
  if (reply === undefined || status === undefined) {
    ({ reply, status } = await answer(job, p, deps));
    await stash(job.id, { ...p, reply, status });
  }
  await deps.slack(job.teamId).post(p.channel, p.threadTs, reply);
  return status;
}

export async function handleJob(job: Job, deps: Deps): Promise<void> {
  try {
    if (job.kind === 'action') {
      await execute((job.payload as { actionId: string }).actionId, job.teamId, deps);
      await finish(job.id, 'done');
    } else if (job.kind === 'reminder') {
      await remind(job, deps);
    } else if (job.kind === 'watch') {
      await watchChecks(job, deps);
    } else {
      await finish(job.id, await handleMessage(job, deps));
    }
  } catch (e) {
    console.error('iş hatası', job.id, e instanceof Error ? e.message : 'bilinmiyor');
    if (job.attempts >= MAX_DELIVERY) return finish(job.id, 'failed');
    const wait = Math.min(15 * 2 ** (job.attempts - 1), 600);
    await release(job.id, e instanceof SlackError ? Math.max(wait, e.retryAfter) : wait);
  }
}
