import { vi } from 'vitest';
import type { SlackApi } from '../src/lib/slack/api';

export function fakeSlack() {
  const api = {
    post: vi.fn<SlackApi['post']>(async () => {}),
    react: vi.fn<SlackApi['react']>(async () => {}),
    unreact: vi.fn<SlackApi['unreact']>(async () => {}),
    replies: vi.fn<SlackApi['replies']>(async () => []),
  };
  return { api, slack: () => api, texts: () => api.post.mock.calls.map((c) => c[2]) };
}
