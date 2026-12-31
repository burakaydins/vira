import { SettingsError, isAdmin, type Admin } from '../teams';
import { gitlabApi } from '../tools/gitlab';
import { jiraApi } from '../tools/jira';
import { trelloApi } from '../tools/trello';
import { saveConnection } from './store';

const list = (s: string) => [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];

/** Yetkiyi denetler; hizmet anahtarı ya da seçimi kabul etmezse ayar hatasına çevirir. */
async function connecting(admin: Admin, code: 'jira' | 'trello' | 'gitlab', work: () => Promise<void>) {
  if (!(await isAdmin(admin.teamId, admin.userId))) throw new SettingsError('yetki');
  try {
    await work();
  } catch (e) {
    if (e instanceof SettingsError) throw e;
    throw new SettingsError(code);
  }
}

export async function connectJira(admin: Admin, f: { site: string; email: string; token: string; projects: string }) {
  await connecting(admin, 'jira', async () => {
    const url = new URL(f.site.trim());
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname) || url.port)
      throw new SettingsError('jira');
    const config = { site: url.origin, email: f.email.trim(), projects: list(f.projects).map((p) => p.toUpperCase()) };
    if (!config.projects.length || !config.projects.every((p) => /^[A-Z][A-Z0-9_]*$/.test(p))) throw new SettingsError('jira');
    const api = jiraApi(config, f.token.trim());
    for (const p of config.projects) await api(`/project/${p}`);
    await saveConnection(admin.teamId, 'jira', { token: f.token.trim() }, config);
  });
}

export async function connectTrello(admin: Admin, f: { key: string; token: string; boards: string }) {
  await connecting(admin, 'trello', async () => {
    const secret = { key: f.key.trim(), token: f.token.trim() };
    const all: { id: string; name: string }[] = await trelloApi(secret)('/members/me/boards?fields=name');
    const boards = list(f.boards).map((name) => {
      const found = all.find((b) => b.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr') || b.id === name);
      if (!found) throw new SettingsError('trellopano');
      return { id: found.id, name: found.name };
    });
    if (!boards.length) throw new SettingsError('trello');
    await saveConnection(admin.teamId, 'trello', secret, { boards });
  });
}

export async function connectGitlab(admin: Admin, f: { token: string; projects: string }) {
  await connecting(admin, 'gitlab', async () => {
    const api = gitlabApi(f.token.trim());
    const projects: string[] = [];
    for (const p of list(f.projects)) projects.push((await api(`/projects/${encodeURIComponent(p)}`)).path_with_namespace);
    if (!projects.length) throw new SettingsError('gitlab');
    await saveConnection(admin.teamId, 'gitlab', { token: f.token.trim() }, { projects });
  });
}
