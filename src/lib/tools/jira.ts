import { z } from 'zod';
import { ToolError, type ToolProvider } from '../agent/tool';
import { teamAccess } from '../connect/access';
import { loadConnection } from '../connect/store';
import { jsonRequest } from './http';

type Config = { site: string; email?: string; cloudId?: string; projects: string[] };

/** `cloudId` varsa OAuth: istekler Atlassian kapısından, yenilenebilir anahtarla gider. */
export const jiraApi = (c: Config, auth: string | (() => Promise<string>)) => async (path: string, method?: string, body?: unknown) => {
  const authorization =
    typeof auth === 'string' ? `Basic ${Buffer.from(`${c.email}:${auth}`).toString('base64')}` : `Bearer ${await auth()}`;
  const base = c.cloudId ? `https://api.atlassian.com/ex/jira/${c.cloudId}` : c.site;
  return jsonRequest('Jira', `${base}/rest/api/3${path}`, { authorization }, method, body);
};

const toDoc = (text: string) => ({
  type: 'doc',
  version: 1,
  content: (text || ' ').split('\n').map((line) => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line }] : [],
  })),
});

const plain = (node: any): string =>
  !node ? '' : node.type === 'text' ? node.text : (node.content ?? []).map(plain).join(node.type === 'doc' ? '\n' : '');

const key = z.string().describe('PROJE-123');
const create = z.object({ project: z.string(), title: z.string().min(1).max(250), body: z.string(), type: z.string().default('Task') });
const comment = z.object({ key, text: z.string().min(1) });

export const jiraProvider: ToolProvider = async (ctx) => {
  const conn = await loadConnection<{ token?: string }, Config>(ctx.teamId, 'jira');
  if (!conn?.config.projects.length) return [];
  const { projects, site } = conn.config;
  const api = jiraApi(conn.config, conn.secret.token ?? (() => teamAccess(ctx.teamId, 'jira')));

  const project = (p: string) => {
    const up = p.toUpperCase();
    if (!projects.includes(up)) throw new ToolError(`${p} projesi Vira’ya açılmamış.`);
    return up;
  };
  const issueKey = (k: string) => {
    const match = /^([A-Za-z][A-Za-z0-9_]*)-(\d+)$/.exec(k);
    if (!match) throw new ToolError('İş anahtarı PROJE-123 biçiminde olmalı.');
    return `${project(match[1])}-${match[2]}`;
  };

  return [
    {
      name: 'jira_search',
      description: `Jira’da iş arar. Projeler: ${projects.join(', ')}. query boşsa son güncellenenler.`,
      kind: 'read',
      schema: z.object({ query: z.string() }),
      run: async ({ query }: { query: string }) => {
        const scope = `project in (${projects.map((p) => `"${p}"`).join(', ')})`;
        const text = query.trim() ? ` AND text ~ "${query.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : '';
        const { issues } = await api('/search/jql', 'POST', {
          jql: `${scope}${text} ORDER BY updated DESC`,
          maxResults: 20,
          fields: ['summary', 'status'],
        });
        return (
          issues.map((i: any) => `${i.key} [${i.fields.status?.name}] ${i.fields.summary} ${site}/browse/${i.key}`).join('\n') ||
          'Sonuç yok.'
        );
      },
    },
    {
      name: 'jira_read',
      description: 'Bir Jira işinin açıklamasını ve yorumlarını okur.',
      kind: 'read',
      schema: z.object({ key }),
      run: async (input: { key: string }) => {
        const k = issueKey(input.key);
        const { fields } = await api(`/issue/${k}?fields=summary,status,description,comment`);
        const comments = (fields.comment?.comments ?? []).slice(-20).map((c: any) => `${c.author?.displayName}: ${plain(c.body)}`);
        return [`${k} [${fields.status?.name}] ${fields.summary}`, plain(fields.description), ...comments].join('\n\n');
      },
    },
    {
      name: 'jira_create',
      description: `Jira’da yeni iş açar. Projeler: ${projects.join(', ')}. Onay ister.`,
      kind: 'write',
      schema: create,
      preview: async (i: z.infer<typeof create>) =>
        `Jira’da iş açılacak\nProje: ${project(i.project)}\nTür: ${i.type}\nBaşlık: ${i.title}\n\n${i.body}`,
      run: async (i: z.infer<typeof create>) => {
        const made = await api('/issue', 'POST', {
          fields: { project: { key: project(i.project) }, summary: i.title, issuetype: { name: i.type }, description: toDoc(i.body) },
        });
        return `İş açıldı: ${site}/browse/${made.key}`;
      },
    },
    {
      name: 'jira_comment',
      description: 'Jira işine yorum yazar. Onay ister.',
      kind: 'write',
      schema: comment,
      preview: async (i: z.infer<typeof comment>) => `Jira’ya yorum yazılacak\nİş: ${issueKey(i.key)}\n\n${i.text}`,
      run: async (i: z.infer<typeof comment>) => {
        const k = issueKey(i.key);
        await api(`/issue/${k}/comment`, 'POST', { body: toDoc(i.text) });
        return `Yorum yazıldı: ${site}/browse/${k}`;
      },
    },
  ];
};
