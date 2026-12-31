import { SettingsError } from '../teams';
import { newFlow, readFlow, redirectUri } from './oauth-flow';
import { authorizeUrl, configured, exchangeCode } from './oauth-providers';
import { pendPersonal, personalLinkValid } from './personal';

const REDIRECT = '/baglan/raindrop/geri';

export async function startRaindrop(link: string): Promise<{ url: string; cookie: string }> {
  if (!configured('raindrop') || !(await personalLinkValid(link))) throw new SettingsError('izin');
  const { state, cookie } = newFlow('raindrop', { link });
  return { url: authorizeUrl('raindrop', redirectUri(REDIRECT), state), cookie };
}

/** Slack'e yazılacak onay kodunu döner. */
export async function finishRaindrop(cookie: string | undefined, state: string, code: string): Promise<string> {
  const flow = readFlow(cookie, state);
  if (flow.provider !== 'raindrop' || !code) throw new SettingsError('izin');
  const tokens = await exchangeCode('raindrop', code, redirectUri(REDIRECT)).catch(() => {
    throw new SettingsError('izin');
  });
  const confirm = await pendPersonal(flow.link, { raindrop: tokens });
  if (!confirm) throw new SettingsError('izin');
  return confirm;
}
