'use server';

import { redirect } from 'next/navigation';
import { SettingsError, deleteTeam, disconnect, saveSettings, setMember, type Admin } from '../../lib/teams';
import { saveAppStore } from '../../lib/connect/appstore';
import { cookies } from 'next/headers';
import { removeMcpServer, setMcpModes } from '../../lib/connect/mcp';
import { startMcp } from '../../lib/connect/mcp-oauth';
import { chooseResources } from '../../lib/connect/oauth';
import { FLOW_COOKIE } from '../../lib/connect/oauth-flow';
import { connectGitlab, connectJira, connectTrello } from '../../lib/connect/trackers';
import { cookieOptions, currentAdmin } from '../../lib/web';

/** `next` bir adres dönerse ayar sayfası yerine oraya gidilir (hizmetin izin sayfası). */
async function run(work: (admin: Admin) => Promise<void>, next?: () => string | undefined) {
  const admin = await currentAdmin();
  if (!admin) redirect('/giris?hata=1');
  let result = 'ok=1';
  try {
    await work(admin);
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    result = `hata=${e.code}`;
  }
  redirect(next?.() ?? `/ayarlar?${result}`);
}

const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? '').trim().replace(',', '.');
  return v ? Number(v) : Number.NaN;
};

export async function save(form: FormData) {
  await run((admin) =>
    saveSettings(admin, {
      provider: (['anthropic', 'gemini', 'openai'] as const).find((p) => p === form.get('provider')) ?? 'anthropic',
      baseUrl: String(form.get('baseUrl') ?? '').trim() || undefined,
      apiKey: String(form.get('apiKey') ?? '').trim() || undefined,
      model: String(form.get('model') ?? '').trim(),
      inputUsdPerMTok: num(form, 'input'),
      outputUsdPerMTok: num(form, 'output'),
      cacheReadUsdPerMTok: num(form, 'cacheRead'),
      monthlyLimitUsd: num(form, 'limit'),
    }),
  );
}

export async function saveMember(form: FormData) {
  await run((admin) =>
    setMember(admin, String(form.get('userId') ?? '').trim().toUpperCase(), {
      isAdmin: form.get('isAdmin') === 'on',
      canReplyReviews: form.get('canReplyReviews') === 'on',
    }),
  );
}

export async function remove(form: FormData) {
  const kind = (['github', 'appstore', 'jira', 'trello', 'gitlab'] as const).find((k) => k === form.get('kind'));
  if (!kind) redirect('/ayarlar');
  await run((admin) => disconnect(admin, kind));
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '');

export async function addJira(form: FormData) {
  await run((admin) =>
    connectJira(admin, { site: text(form, 'site'), email: text(form, 'email'), token: text(form, 'token'), projects: text(form, 'projects') }),
  );
}
export async function addTrello(form: FormData) {
  await run((admin) => connectTrello(admin, { key: text(form, 'key'), token: text(form, 'token'), boards: text(form, 'boards') }));
}
export async function addGitlab(form: FormData) {
  await run((admin) => connectGitlab(admin, { token: text(form, 'token'), projects: text(form, 'projects') }));
}

export async function addMcp(form: FormData) {
  let consent: string | undefined;
  await run(async (admin) => {
    const started = await startMcp(admin, { name: text(form, 'name'), url: text(form, 'url'), token: text(form, 'token') });
    if (!('url' in started)) return;
    (await cookies()).set(FLOW_COOKIE, started.cookie, { ...cookieOptions(), maxAge: 600 });
    consent = started.url;
  }, () => consent);
}
export async function chooseShared(form: FormData) {
  const provider = (['trello', 'gitlab', 'jira'] as const).find((k) => k === form.get('provider'));
  if (!provider) redirect('/ayarlar');
  await run((admin) => chooseResources(admin, provider, form.getAll('id').map(String)));
}
export async function saveMcp(form: FormData) {
  const modes = Object.fromEntries(
    [...form.entries()].filter(([k]) => k.startsWith('mode:')).map(([k, v]) => [k.slice(5), String(v)]),
  );
  await run((admin) => setMcpModes(admin, Number(form.get('id')), modes));
}
export async function dropMcp(form: FormData) {
  await run((admin) => removeMcpServer(admin, Number(form.get('id'))));
}

export async function removeTeam(form: FormData) {
  const admin = await currentAdmin();
  if (!admin) redirect('/giris?hata=1');
  if (String(form.get('onay') ?? '').trim().toLocaleUpperCase('tr') !== 'SİL') redirect('/ayarlar?hata=onay');
  await deleteTeam(admin);
  redirect('/?silindi=1');
}

export async function connectAppStore(form: FormData) {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  await run((admin) =>
    saveAppStore(admin, { issuerId: text('issuerId'), keyId: text('keyId'), p8: text('p8') }),
  );
}
