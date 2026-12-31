import { setTimeout as sleep } from 'node:timers/promises';
import { callModel } from '../lib/ai/model';
import { claim, cleanup, renew } from '../lib/queue';
import { slack } from '../lib/slack/api';
import { handleJob } from './handle';

const deps = { slack, call: callModel };

async function loop() {
  for (;;) {
    try {
      const job = await claim();
      if (!job) {
        await sleep(500);
        continue;
      }
      const beat = setInterval(() => void renew(job.id).catch(() => {}), 60_000);
      try {
        await handleJob(job, deps);
      } finally {
        clearInterval(beat);
      }
    } catch (e) {
      console.error('kuyruk hatası', e instanceof Error ? e.message : 'bilinmiyor');
      await sleep(5000);
    }
  }
}

const tidy = () => cleanup().catch((e) => console.error('temizlik hatası', e instanceof Error ? e.message : 'bilinmiyor'));
void tidy();
setInterval(tidy, 3_600_000);

const n = Number(process.env.WORKER_CONCURRENCY) || 4;
console.log(`Vira işçisi çalışıyor (${n})`);
await Promise.all(Array.from({ length: n }, loop));
