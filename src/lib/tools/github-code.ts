import { z } from 'zod';
import { ToolError, type Ctx, type Tool, type ToolProvider } from '../agent/tool';
import { GithubError } from '../connect/github';
import { githubLogin } from '../connect/github-user';
import { enqueue } from '../queue';
import { lineDiff } from './diff';
import { filePath, repoAccess } from './github-repo';

/** Derleme ve CI sırasında çalışan dosyalar Vira'dan değiştirilemez: onay kartından kaçabilecek etki büyük. */
const PROTECTED = [
  /(^|\/)\.(github|gitlab|circleci|buildkite|husky)(\/|$)/i,
  /(^|\/)(fastlane|ci_scripts|scripts)\//i,
  /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|Makefile|Jenkinsfile|Rakefile|Gemfile(\.lock)?|Podfile|Package(@swift-[\d.]+)?\.swift)$/i,
  /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/i,
  /(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|bitrise\.yml|codemagic\.yaml|\.gitmodules|\.gitattributes)$/i,
  /\.(pbxproj|xcscheme|xcconfig|xctestplan|podspec|sh|rb)$/i,
];

function safePath(path: string): string {
  if (path.startsWith('/') || path.split('/').some((s) => s === '' || s === '.' || s === '..'))
    throw new ToolError('Dosya yolu geçersiz.');
  if (PROTECTED.some((p) => p.test(path)))
    throw new ToolError(`${path} derleme ya da CI dosyası; Vira bunu değiştiremez, elle yapılmalı.`);
  return path;
}

const BRANCH = /^vira\/[A-Za-z0-9_-]+([./-][A-Za-z0-9_-]+)*$/;
function safeBranch(branch: string): string {
  if (!BRANCH.test(branch) || branch.endsWith('.lock'))
    throw new ToolError('Vira yalnız "vira/…" adlı dallara yazar.');
  return branch;
}

const repo = z.string().describe('sahip/ad');
const change = z.object({
  repo,
  branch: z.string().describe('vira/kisa-ad'),
  message: z.string().min(1).max(200),
  changes: z
    .array(z.object({ path: z.string(), content: z.string().nullable().describe('Dosyanın tam yeni içeriği; silmek için null') }))
    .min(1)
    .max(20),
  base: z.string().optional().describe('Vira doldurur'),
});
const openPr = z.object({ repo, branch: z.string(), title: z.string().min(1), body: z.string() });
const merge = z.object({ repo, number: z.number().int().positive(), sha: z.string().optional().describe('Vira doldurur') });
const byNumber = z.object({ repo, number: z.number().int().positive() });

export const codeTools: ToolProvider = async (ctx) => {
  const access = await repoAccess(ctx.teamId);
  if (!access) return [];
  const { client, allowed } = access;
  const linked = async (c: Ctx) => !!(await githubLogin(c.teamId, c.userId));

  /** İsteyen kişinin o depoda kendi yazma yetkisi olmalı; her adımda yeniden sorulur. */
  async function writable(name: string): Promise<string> {
    const full = await allowed(name);
    const login = await githubLogin(ctx.teamId, ctx.userId);
    if (!login) throw new ToolError('Önce GitHub hesabını bağla: bana özelden "github bağla" yaz.');
    const api = await client();
    const found = await api.get(`/repos/${full}/collaborators/${encodeURIComponent(login)}/permission`).catch((e) => {
      if (e instanceof GithubError && e.status === 404) return { permission: 'none' };
      throw e;
    });
    if (!['admin', 'write', 'maintain'].includes(found.permission))
      throw new ToolError(`${full} deposunda yazma yetkin yok.`);
    return full;
  }

  async function headOf(full: string, branch: string): Promise<string | null> {
    try {
      const ref = await (await client()).get(`/repos/${full}/git/ref/heads/${filePath(branch)}`);
      return ref.object.sha;
    } catch (e) {
      if (e instanceof GithubError && e.status === 404) return null;
      throw e;
    }
  }

  async function startPoint(full: string, branch: string) {
    const existing = await headOf(full, branch);
    if (existing) return { sha: existing, exists: true };
    const { default_branch } = await (await client()).get(`/repos/${full}`);
    const sha = await headOf(full, default_branch);
    if (!sha) throw new ToolError('Depoda henüz commit yok.');
    return { sha, exists: false };
  }

  async function current(full: string, path: string, ref: string): Promise<string> {
    try {
      const data = await (await client()).get(`/repos/${full}/contents/${filePath(path)}?ref=${ref}`);
      if (Array.isArray(data) || data.type !== 'file' || data.encoding === 'none')
        throw new ToolError(`${path} metin dosyası değil.`);
      return Buffer.from(data.content, 'base64').toString('utf8');
    } catch (e) {
      if (e instanceof GithubError && e.status === 404) return '';
      throw e;
    }
  }

  async function checkSummary(full: string, sha: string): Promise<string> {
    const { check_runs } = await (await client()).get(`/repos/${full}/commits/${sha}/check-runs?per_page=100`);
    if (!check_runs?.length) return 'Derleme/test sonucu yok.';
    return check_runs
      .map((c: any) => `${c.name}: ${c.status === 'completed' ? c.conclusion : 'sürüyor'}`)
      .join('\n');
  }

  async function pull(full: string, number: number) {
    return (await client()).get(`/repos/${full}/pulls/${number}`);
  }
  async function pullFiles(full: string, number: number): Promise<any[]> {
    return (await client()).get(`/repos/${full}/pulls/${number}/files?per_page=100`);
  }

  const tools: Tool[] = [
    {
      name: 'github_change_files',
      description:
        'vira/ ile başlayan bir dalda dosya oluşturur, değiştirir ya da siler (tek commit). Önce github_read_file ile dosyayı oku ve tam yeni içeriği ver. Onay ister.',
      kind: 'write',
      schema: change,
      allowed: linked,
      preview: async (input: z.infer<typeof change>) => {
        const full = await writable(input.repo);
        const branch = safeBranch(input.branch);
        const paths = input.changes.map((c) => safePath(c.path));
        if (new Set(paths).size !== paths.length) throw new ToolError('Aynı dosya iki kez verilmiş.');
        const start = await startPoint(full, branch);
        // Onaylanan hal budur; dal bu arada ilerlerse yazılmaz.
        input.base = start.sha;
        const diffs = [];
        for (const c of input.changes) {
          const before = await current(full, c.path, start.sha);
          if (c.content === null) diffs.push(`SİLİNECEK: ${c.path}\n${lineDiff(before, '')}`);
          else diffs.push(`${before ? 'DEĞİŞECEK' : 'YENİ'}: ${c.path}\n${lineDiff(before, c.content)}`);
        }
        return `GitHub’da commit atılacak\nDepo: ${full}\nDal: ${branch}${start.exists ? '' : ' (yeni)'}\nMesaj: ${input.message}\n\n${diffs.join('\n\n')}`;
      },
      run: async (input: z.infer<typeof change>) => {
        const full = await writable(input.repo);
        const branch = safeBranch(input.branch);
        input.changes.forEach((c) => safePath(c.path));
        const start = await startPoint(full, branch);
        if (start.sha !== input.base) throw new ToolError('Dal onaydan sonra değişti; değişikliği yeniden iste.');
        const api = await client();
        const { tree } = await api.get(`/repos/${full}/git/commits/${start.sha}`);
        const next = await api.post(`/repos/${full}/git/trees`, {
          base_tree: tree.sha,
          tree: input.changes.map((c) => ({
            path: c.path,
            mode: '100644',
            type: 'blob',
            ...(c.content === null ? { sha: null } : { content: c.content }),
          })),
        });
        const commit = await api.post(`/repos/${full}/git/commits`, {
          message: input.message,
          tree: next.sha,
          parents: [start.sha],
        });
        if (start.exists)
          await api.patch(`/repos/${full}/git/refs/heads/${filePath(branch)}`, { sha: commit.sha, force: false });
        else await api.post(`/repos/${full}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
        return `${full} deposunda ${branch} dalına commit atıldı: https://github.com/${full}/tree/${branch}`;
      },
    },
    {
      name: 'github_open_pr',
      description: 'vira/ dalından varsayılan dala PR açar ve derleme sonucunu izler. Onay ister.',
      kind: 'write',
      schema: openPr,
      allowed: linked,
      preview: async (input: z.infer<typeof openPr>) => {
        const full = await writable(input.repo);
        return `PR açılacak\nDepo: ${full}\nDal: ${safeBranch(input.branch)}\nBaşlık: ${input.title}\n\n${input.body}`;
      },
      run: async (input: z.infer<typeof openPr>, c: Ctx) => {
        const full = await writable(input.repo);
        const branch = safeBranch(input.branch);
        const api = await client();
        const { default_branch } = await api.get(`/repos/${full}`);
        const made = await api.post(`/repos/${full}/pulls`, {
          title: input.title,
          body: input.body,
          head: branch,
          base: default_branch,
        });
        const [channel, threadTs] = c.threadKey.split(':');
        await enqueue({
          teamId: c.teamId,
          // Ayrı konu anahtarı: izleme, konuşmadaki sonraki mesajları bekletmesin.
          threadKey: `watch:${full}:${made.head.sha}`,
          dedupeKey: `watch:${full}:${made.head.sha}`,
          kind: 'watch',
          payload: { repo: full, sha: made.head.sha, number: made.number, channel, threadTs, since: Date.now() },
        });
        return `PR açıldı: ${made.html_url}`;
      },
    },
    {
      name: 'github_read_pr',
      description: 'Bir PR’ın durumunu, değişen dosyalarını ve derleme/test sonuçlarını okur.',
      kind: 'read',
      schema: byNumber,
      run: async ({ repo: name, number }: z.infer<typeof byNumber>) => {
        const full = await allowed(name);
        const p = await pull(full, number);
        const files = await pullFiles(full, number);
        return [
          `#${p.number} [${p.merged ? 'birleştirildi' : p.state}] ${p.title}`,
          `${p.head.ref} → ${p.base.ref}`,
          (p.body ?? '').slice(0, 2000),
          await checkSummary(full, p.head.sha),
          ...files.map((f) => `${f.status} ${f.filename} (+${f.additions} -${f.deletions})\n${(f.patch ?? '').slice(0, 3000)}`),
        ].join('\n\n');
      },
    },
    {
      name: 'github_merge_pr',
      description: 'PR’ı birleştirir (squash). Yalnız kullanıcı açıkça birleştirmeni isterse. Onay ister.',
      kind: 'write',
      schema: merge,
      allowed: linked,
      preview: async (input: z.infer<typeof merge>) => {
        const full = await writable(input.repo);
        const p = await pull(full, input.number);
        if (p.state !== 'open') throw new ToolError('Bu PR açık değil.');
        input.sha = p.head.sha;
        const files = await pullFiles(full, input.number);
        const checks = await checkSummary(full, p.head.sha).catch(() => 'Derleme sonucu okunamadı.');
        return [
          `PR birleştirilecek (squash)\nDepo: ${full}\n#${p.number} ${p.title}\n${p.head.ref} → ${p.base.ref}`,
          files.map((f) => `${f.status} ${f.filename} (+${f.additions} -${f.deletions})`).join('\n') +
            (p.changed_files > files.length ? `\n… ve ${p.changed_files - files.length} dosya daha (GitHub’dan bak)` : ''),
          checks,
        ].join('\n\n');
      },
      run: async (input: z.infer<typeof merge>) => {
        const full = await writable(input.repo);
        if (!input.sha) throw new ToolError('Onaylanan sürüm belli değil.');
        await (await client()).put(`/repos/${full}/pulls/${input.number}/merge`, {
          sha: input.sha,
          merge_method: 'squash',
        });
        return `PR #${input.number} birleştirildi: https://github.com/${full}/pull/${input.number}`;
      },
    },
  ];
  return tools;
};
