import type { Ctx, Tool, ToolProvider } from '../agent/tool';
import { appStoreProvider } from './appstore';
import { gitlabProvider } from './gitlab';
import { jiraProvider } from './jira';
import { mcpProvider } from './mcp';
import { readingProvider } from './reading';
import { scheduleProvider } from './schedule';
import { trelloProvider } from './trello';
import { webProvider } from './web';
import { githubProvider } from './github';
import { codeTools } from './github-code';

export const providers: ToolProvider[] = [githubProvider, codeTools, appStoreProvider, jiraProvider, trelloProvider, gitlabProvider, mcpProvider, webProvider, scheduleProvider, readingProvider];

/** Liste ekipte herkese aynıdır (konu hafızası korunur); `allowed` kullanım anında denetlenir. */
export async function toolsFor(ctx: Ctx, from: ToolProvider[] = providers): Promise<Tool[]> {
  const out: Tool[] = [];
  const names = new Set<string>();
  for (const provider of from) {
    for (const t of await provider(ctx)) {
      if (t.kind === 'write' && !t.preview) throw new Error(`${t.name}: yazma aracında önizleme yok`);
      if (names.has(t.name)) throw new Error(`${t.name} iki kez tanımlı`);
      names.add(t.name);
      out.push(t);
    }
  }
  return out;
}
