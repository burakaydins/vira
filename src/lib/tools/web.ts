import { z } from 'zod';
import { ToolError, type ToolProvider } from '../agent/tool';
import { BadKeyError, BudgetError, NoKeyError, RateError } from '../ai/errors';
import { searchWeb } from '../ai/search';

export const webProvider: ToolProvider = async () => [
  {
    name: 'web_search',
    description: 'Güncel bilgi için web’de arar. Sorguya ekibin gizli bilgisini, kodunu ya da kişisel veri koyma.',
    kind: 'read',
    schema: z.object({ query: z.string().min(1).max(400) }),
    run: async ({ query }: { query: string }, ctx) => {
      try {
        return await searchWeb(ctx.teamId, query);
      } catch (e) {
        if (e instanceof BudgetError) throw new ToolError('Harcama sınırı doldu.');
        if (e instanceof RateError) throw new ToolError('Web araması yapılamadı: yapay zekâ anahtarının arama kotası yok ya da doldu.');
        if (e instanceof NoKeyError || e instanceof BadKeyError) throw new ToolError('Yapay zekâ anahtarı geçersiz.');
        throw e;
      }
    },
  },
];
