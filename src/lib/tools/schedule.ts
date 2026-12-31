import { z } from 'zod';
import { ToolError, type Ctx, type ToolProvider } from '../agent/tool';
import { finish } from '../queue';
import { addReminder, pendingReminders } from '../schedule';

const MAX = 20;
const HORIZON = 90 * 86_400_000;

const add = z.object({
  text: z.string().min(1).max(1000),
  at: z.iso.datetime({ offset: true }).optional().describe('Saat dilimli zaman, ör. 2027-01-05T09:00:00+03:00'),
  inMinutes: z.number().int().positive().optional().describe('Şu andan kaç dakika sonra'),
  daily: z.boolean().default(false),
  run: z.boolean().default(false).describe('true: metni zamanı gelince bir istek olarak yap (ör. günlük özet)'),
});

function when(i: z.infer<typeof add>): number {
  const at = i.at ? Date.parse(i.at) : i.inMinutes ? Date.now() + i.inMinutes * 60_000 : Number.NaN;
  if (Number.isNaN(at)) throw new ToolError('Zaman belirtilmedi.');
  if (at < Date.now() - 60_000 || at > Date.now() + HORIZON) throw new ToolError('Zaman geçmişte ya da 90 günden uzak.');
  return at;
}
const offset = () => process.env.TIMEZONE_OFFSET || '+03:00';
const show = (ms: number) => new Date(ms).toLocaleString('tr-TR', { timeZone: offset(), dateStyle: 'medium', timeStyle: 'short' });

export const scheduleProvider: ToolProvider = async () => [
  {
    name: 'schedule_add',
    description: `Bu konuşmaya hatırlatma ya da zamanlı/günlük görev kurar. Kullanıcının saat dilimi ${offset()}. Onay ister.`,
    kind: 'write',
    schema: add,
    preview: async (i: z.infer<typeof add>) =>
      `${i.run ? 'Zamanlı görev' : 'Hatırlatma'} kurulacak\nZaman: ${show(when(i))}${i.daily ? ' ve her gün aynı saatte' : ''}\n\n${i.text}`,
    run: async (i: z.infer<typeof add>, c: Ctx) => {
      if ((await pendingReminders(c.teamId, c.userId)).length >= MAX) throw new ToolError(`En çok ${MAX} planlanmış görev olabilir.`);
      const at = when(i);
      const [channel, threadTs] = c.threadKey.split(':');
      await addReminder(c.teamId, { userId: c.userId, channel, threadTs, text: i.text, at, daily: i.daily, run: i.run });
      return `Kuruldu: ${show(at)}${i.daily ? ' (her gün)' : ''}`;
    },
  },
  {
    name: 'schedule_list',
    description: 'Kişinin planlanmış hatırlatma ve görevlerini listeler.',
    kind: 'read',
    schema: z.object({}),
    run: async (_i, c) =>
      (await pendingReminders(c.teamId, c.userId)).map((r) => `${r.id}: ${show(r.at)}${r.daily ? ' (her gün)' : ''} ${r.text}`).join('\n') ||
      'Planlanmış görev yok.',
  },
  {
    name: 'schedule_cancel',
    description: 'Kişinin planlanmış görevini iptal eder (kimlik schedule_list’ten).',
    kind: 'write',
    preview: async ({ id }: { id: number }) => `Planlanmış görev iptal edilecek (${id})`,
    schema: z.object({ id: z.number().int() }),
    run: async ({ id }: { id: number }, c) => {
      if (!(await pendingReminders(c.teamId, c.userId)).some((r) => r.id === id)) throw new ToolError('Böyle bir görevin yok.');
      await finish(id, 'done');
      return 'İptal edildi.';
    },
  },
];
