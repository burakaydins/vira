import { z } from 'zod';
import { ToolError, type ToolProvider } from '../agent/tool';
import { filePath, repoAccess } from './github-repo';

const MAX_FILE = 100_000;
const repo = z.string().describe('sahip/ad');

export const githubProvider: ToolProvider = async (ctx) => {
  const access = await repoAccess(ctx.teamId);
  if (!access) return [];
  const { client, repos, allowed } = access;

  const clean = (q: string) => q.replace(/(^|\s)-?(repo|org|user):\S+/gi, ' ').trim();

  const issue = z.object({ repo, title: z.string().min(1), body: z.string() });

  return [
    {
      name: 'github_list_repos',
      description: 'Vira’ya açılmış GitHub depolarını listeler.',
      kind: 'read',
      schema: z.object({}),
      run: async () => (await repos()).join('\n') || 'Depo yok.',
    },
    {
      name: 'github_read_file',
      description: 'Depodan dosya okur; yol klasörse içindekileri listeler. Kök için path boş.',
      kind: 'read',
      schema: z.object({ repo, path: z.string(), ref: z.string().optional() }),
      run: async ({ repo: name, path, ref }: { repo: string; path: string; ref?: string }) => {
        const encoded = filePath(path);
        const full = await allowed(name);
        const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
        const data = await (await client()).get(
          `/repos/${full}/contents/${encoded}${query}`,
        );
        if (Array.isArray(data))
          return data.map((e) => (e.type === 'dir' ? `${e.name}/` : e.name)).join('\n');
        if (data.type !== 'file' || !data.content) throw new ToolError('Bu dosya okunamıyor.');
        const text = Buffer.from(data.content, 'base64').toString('utf8');
        return text.length > MAX_FILE ? `${text.slice(0, MAX_FILE)}\n… (dosya kesildi)` : text;
      },
    },
    {
      name: 'github_search_code',
      description: 'Bir depoda kod arar.',
      kind: 'read',
      schema: z.object({ repo, query: z.string().min(1) }),
      run: async ({ repo: name, query }: { repo: string; query: string }) => {
        const full = await allowed(name);
        const q = encodeURIComponent(`${clean(query)} repo:${full}`);
        const { items } = await (await client()).get(`/search/code?per_page=30&q=${q}`);
        const paths = items
          .filter((i: any) => i.repository.full_name === full)
          .map((i: any) => i.path);
        return paths.join('\n') || 'Sonuç yok.';
      },
    },
    {
      name: 'github_search_issues',
      description: 'Bir depoda iş (issue) arar. query boşsa son açık işleri getirir.',
      kind: 'read',
      schema: z.object({ repo, query: z.string() }),
      run: async ({ repo: name, query }: { repo: string; query: string }) => {
        const full = await allowed(name);
        const q = encodeURIComponent(`${clean(query) || 'is:open'} is:issue repo:${full}`);
        const { items } = await (await client()).get(`/search/issues?per_page=20&q=${q}`);
        const lines = items
          .filter((i: any) => i.repository_url.toLowerCase().endsWith(`/repos/${full.toLowerCase()}`))
          .map((i: any) => `#${i.number} [${i.state}] ${i.title} ${i.html_url}\n${(i.body ?? '').slice(0, 500)}`);
        return lines.join('\n\n') || 'Sonuç yok.';
      },
    },
    {
      name: 'github_create_issue',
      description: 'Depoda yeni iş (issue) açar. Onay ister.',
      kind: 'write',
      schema: issue,
      preview: async ({ repo: name, title, body }: z.infer<typeof issue>) =>
        `GitHub’da iş açılacak\nDepo: ${await allowed(name)}\nBaşlık: ${title}\n\n${body}`,
      run: async ({ repo: name, title, body }: z.infer<typeof issue>) => {
        const full = await allowed(name);
        const made = await (await client()).post(`/repos/${full}/issues`, { title, body });
        return `İş açıldı: ${made.html_url}`;
      },
    },
  ];
};
