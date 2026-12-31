import { z } from 'zod';
import { ToolError, type ToolProvider } from '../agent/tool';
import { teamAccess } from '../connect/access';
import { loadConnection } from '../connect/store';
import { filePath } from './github-repo';
import { jsonRequest } from './http';

/** Metin: elle girilen kişisel anahtar. İşlev: OAuth erişim anahtarı (istek anında yenilenir). */
export const gitlabApi = (auth: string | (() => Promise<string>)) => async (path: string, method?: string, body?: unknown) => {
  const headers: Record<string, string> =
    typeof auth === 'string' ? { 'private-token': auth } : { authorization: `Bearer ${await auth()}` };
  return jsonRequest('GitLab', `https://gitlab.com/api/v4${path}`, headers, method, body);
};

const project = z.string().describe('grup/proje');
const create = z.object({ project, title: z.string().min(1), body: z.string() });

export const gitlabProvider: ToolProvider = async (ctx) => {
  const conn = await loadConnection<{ token?: string }, { projects: string[] }>(ctx.teamId, 'gitlab');
  if (!conn?.config.projects.length) return [];
  const api = gitlabApi(conn.secret.token ?? (() => teamAccess(ctx.teamId, 'gitlab')));
  const { projects } = conn.config;
  const allowed = (name: string) => {
    const found = projects.find((p) => p.toLowerCase() === name.toLowerCase());
    if (!found) throw new ToolError(`${name} projesi Vira’ya açılmamış.`);
    return { name: found, id: encodeURIComponent(found) };
  };

  return [
    {
      name: 'gitlab_read_file',
      description: `GitLab projesinden dosya okur; klasörse içini listeler. Kök için path boş. Projeler: ${projects.join(', ')}.`,
      kind: 'read',
      schema: z.object({ project, path: z.string() }),
      run: async (i: { project: string; path: string }) => {
        const p = allowed(i.project);
        filePath(i.path);
        const path = i.path.split('/').filter(Boolean).join('/');
        if (path) {
          try {
            const file = await api(`/projects/${p.id}/repository/files/${encodeURIComponent(path)}?ref=HEAD`);
            return Buffer.from(file.content, 'base64').toString('utf8').slice(0, 100_000);
          } catch (e) {
            if (!(e instanceof ToolError)) throw e;
          }
        }
        const tree = await api(`/projects/${p.id}/repository/tree?per_page=100&path=${encodeURIComponent(path)}`);
        return tree.map((e: any) => (e.type === 'tree' ? `${e.name}/` : e.name)).join('\n') || 'Boş.';
      },
    },
    {
      name: 'gitlab_search_issues',
      description: 'GitLab projesinde iş (issue) arar. query boşsa açık işler.',
      kind: 'read',
      schema: z.object({ project, query: z.string() }),
      run: async (i: { project: string; query: string }) => {
        const p = allowed(i.project);
        const q = new URLSearchParams(i.query ? { search: i.query, per_page: '20' } : { state: 'opened', per_page: '20' });
        const issues = await api(`/projects/${p.id}/issues?${q}`);
        return (
          issues
            .map((x: any) => `#${x.iid} [${x.state}] ${x.title} ${x.web_url}\n${(x.description ?? '').slice(0, 500)}`)
            .join('\n\n') || 'Sonuç yok.'
        );
      },
    },
    {
      name: 'gitlab_merge_requests',
      description: 'GitLab projesindeki açık birleştirme isteklerini listeler.',
      kind: 'read',
      schema: z.object({ project }),
      run: async (i: { project: string }) => {
        const list = await api(`/projects/${allowed(i.project).id}/merge_requests?state=opened&per_page=20`);
        return list.map((m: any) => `!${m.iid} ${m.title} (${m.source_branch} → ${m.target_branch}) ${m.web_url}`).join('\n') || 'Açık istek yok.';
      },
    },
    {
      name: 'gitlab_create_issue',
      description: 'GitLab projesinde iş açar. Onay ister.',
      kind: 'write',
      schema: create,
      preview: async (i: z.infer<typeof create>) =>
        `GitLab’da iş açılacak\nProje: ${allowed(i.project).name}\nBaşlık: ${i.title}\n\n${i.body}`,
      run: async (i: z.infer<typeof create>) => {
        const made = await api(`/projects/${allowed(i.project).id}/issues`, 'POST', { title: i.title, description: i.body });
        return `İş açıldı: ${made.web_url}`;
      },
    },
  ];
};
