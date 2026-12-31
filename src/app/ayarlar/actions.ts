'use server';

import { redirect } from 'next/navigation';
import { SettingsError, deleteTeam, disconnect, saveSettings, setMember, type Admin } from '../../lib/teams';
import { saveAppStore } from '../../lib/connect/appstore';
import { addMcpServer, removeMcpServer, setMcpReadOnly } from '../../lib/connect/mcp';
import { connectGitlab, connectJira, connectTrello } from '../../lib/connect/trackers';
import { currentAdmin } from '../../lib/web';

async function run(work: (admin: Admin) => Promise<void>) {
  const admin = await currentAdmin();
  if (!admin) redirect('/giris?hata=1');
  let result = 'ok=1';
  try {
    await work(admin);
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    result = `hata=${e.code}`;
  }
  redirect(`/ayarlar?${result}`);
}

const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? '').trim().replace(',', '.');
  return v ? Number(v) : Number.NaN;
};

export async function save(form: FormData) {
  await run((admin) =>
    saveSettings(admin, {
      provider: form.get('provider') === 'gemini' ? 'gemini' : 'anthropic',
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
  await run((admin) => addMcpServer(admin, { name: text(form, 'name'), url: text(form, 'url'), token: text(form, 'token') }));
}
export async function saveMcp(form: FormData) {
  await run((admin) => setMcpReadOnly(admin, Number(form.get('id')), form.getAll('readOnly').map(String)));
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
