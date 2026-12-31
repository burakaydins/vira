import { z } from 'zod';
import { ToolError, type ToolProvider } from '../agent/tool';
import { loadConnection } from '../connect/store';
import { jsonRequest } from './http';

type Secret = { key: string; token: string };
type Config = { boards: { id: string; name: string }[] };

/** Anahtar adrese değil başlığa konur: adresler kayıtlara düşebilir. */
export const trelloApi = (s: Secret) => (path: string, method?: string, body?: unknown) =>
  jsonRequest('Trello', `https://api.trello.com/1${path}`, {
    authorization: `OAuth oauth_consumer_key="${encodeURIComponent(s.key)}", oauth_token="${encodeURIComponent(s.token)}"`,
  }, method, body);

const id = z.string().regex(/^[A-Za-z0-9]{8,32}$/);
const create = z.object({ list: id.describe('trello_lists ile bulunan liste kimliği'), title: z.string().min(1), body: z.string() });
const comment = z.object({ card: id, text: z.string().min(1) });

export const trelloProvider: ToolProvider = async (ctx) => {
  const conn = await loadConnection<Secret, Config>(ctx.teamId, 'trello');
  if (!conn?.config.boards.length) return [];
  const api = trelloApi(conn.secret);
  const { boards } = conn.config;
  const boardName = (boardId: string) => {
    const found = boards.find((b) => b.id === boardId);
    if (!found) throw new ToolError('Bu pano Vira’ya açılmamış.');
    return found.name;
  };
  const card = async (cardId: string) => {
    const c = await api(`/cards/${cardId}?fields=name,desc,idBoard,shortUrl`);
    boardName(c.idBoard);
    return c;
  };
  const listOf = async (listId: string) => {
    const l = await api(`/lists/${listId}?fields=name,idBoard`);
    return { name: l.name as string, board: boardName(l.idBoard) };
  };

  return [
    {
      name: 'trello_lists',
      description: 'Vira’ya açık Trello panolarını ve listelerini (kimlikleriyle) gösterir.',
      kind: 'read',
      schema: z.object({}),
      run: async () => {
        const out = [];
        for (const b of boards) {
          const lists = await api(`/boards/${b.id}/lists?fields=name`);
          out.push(`${b.name}\n${lists.map((l: any) => `- ${l.name} (${l.id})`).join('\n')}`);
        }
        return out.join('\n\n');
      },
    },
    {
      name: 'trello_search',
      description: 'Trello kartlarında arar.',
      kind: 'read',
      schema: z.object({ query: z.string().min(1) }),
      run: async ({ query }: { query: string }) => {
        const q = new URLSearchParams({ query, modelTypes: 'cards', idBoards: boards.map((b) => b.id).join(','), cards_limit: '20' });
        const { cards } = await api(`/search?${q}`);
        const mine = cards.filter((c: any) => boards.some((b) => b.id === c.idBoard));
        return mine.map((c: any) => `${c.name} (${c.id}) ${c.shortUrl}`).join('\n') || 'Sonuç yok.';
      },
    },
    {
      name: 'trello_read',
      description: 'Bir Trello kartını ve yorumlarını okur.',
      kind: 'read',
      schema: z.object({ card: id }),
      run: async (i: { card: string }) => {
        const c = await card(i.card);
        const actions = await api(`/cards/${i.card}/actions?filter=commentCard&limit=20`);
        return [c.name, c.desc, ...actions.map((a: any) => `${a.memberCreator?.fullName}: ${a.data.text}`)].join('\n\n');
      },
    },
    {
      name: 'trello_create',
      description: 'Trello listesine kart ekler. Onay ister.',
      kind: 'write',
      schema: create,
      preview: async (i: z.infer<typeof create>) => {
        const l = await listOf(i.list);
        return `Trello kartı eklenecek\nPano: ${l.board}\nListe: ${l.name}\nBaşlık: ${i.title}\n\n${i.body}`;
      },
      run: async (i: z.infer<typeof create>) => {
        await listOf(i.list);
        const made = await api('/cards', 'POST', { idList: i.list, name: i.title, desc: i.body });
        return `Kart eklendi: ${made.shortUrl}`;
      },
    },
    {
      name: 'trello_comment',
      description: 'Trello kartına yorum yazar. Onay ister.',
      kind: 'write',
      schema: comment,
      preview: async (i: z.infer<typeof comment>) => `Trello’ya yorum yazılacak\nKart: ${(await card(i.card)).name}\n\n${i.text}`,
      run: async (i: z.infer<typeof comment>) => {
        const c = await card(i.card);
        await api(`/cards/${i.card}/actions/comments`, 'POST', { text: i.text });
        return `Yorum yazıldı: ${c.shortUrl ?? c.name}`;
      },
    },
  ];
};
