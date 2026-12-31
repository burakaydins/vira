import { uniqueIndex,
  boolean,
  index,
  integer,
  json,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { mode: 'number' });

export const teams = pgTable('teams', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  botToken: text('bot_token').notNull(),
  anthropicKey: text('anthropic_key'),
  provider: text('provider', { enum: ['anthropic', 'gemini', 'openai'] }).notNull().default('anthropic'),
  geminiKey: text('gemini_key'),
  openaiKey: text('openai_key'),
  apiBaseUrl: text('api_base_url'),
  model: text('model').notNull(),
  inputUsdPerMTok: money('input_usd_per_mtok').notNull(),
  outputUsdPerMTok: money('output_usd_per_mtok').notNull(),
  cacheReadUsdPerMTok: money('cache_read_usd_per_mtok').notNull(),
  monthlyLimitUsd: money('monthly_limit_usd').notNull(),
});

export const members = pgTable(
  'members',
  {
    teamId: text('team_id').notNull(),
    slackUserId: text('slack_user_id').notNull(),
    isAdmin: boolean('is_admin').notNull().default(false),
    canReplyReviews: boolean('can_reply_reviews').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.slackUserId] })],
);

export const jobs = pgTable(
  'jobs',
  {
    id: serial('id').primaryKey(),
    teamId: text('team_id').notNull(),
    threadKey: text('thread_key').notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    kind: text('kind', { enum: ['message', 'action', 'watch', 'reminder'] }).notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed'] })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(0),
    leaseUntil: at('lease_until'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('jobs_status').on(t.status, t.id)],
);

export const threads = pgTable(
  'threads',
  {
    teamId: text('team_id').notNull(),
    threadKey: text('thread_key').notNull(),
    fingerprint: text('fingerprint').notNull().default(''),
    messages: json('messages').$type<unknown[]>().notNull().default([]),
    notes: jsonb('notes').$type<string[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.threadKey] })],
);

export const actions = pgTable('actions', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull(),
  threadKey: text('thread_key').notNull(),
  requester: text('requester').notNull(),
  tool: text('tool').notNull(),
  input: jsonb('input').notNull(),
  preview: text('preview').notNull(),
  status: text('status', {
    enum: ['pending', 'approved', 'running', 'done', 'failed', 'cancelled', 'unknown'],
  })
    .notNull()
    .default('pending'),
  expiresAt: at('expires_at').notNull(),
  result: text('result'),
  reported: boolean('reported').notNull().default(false),
});

export const usage = pgTable(
  'usage',
  {
    id: serial('id').primaryKey(),
    teamId: text('team_id').notNull(),
    costUsd: money('cost_usd').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('usage_team_time').on(t.teamId, t.createdAt)],
);

export const sessions = pgTable('sessions', {
  hash: text('hash').primaryKey(),
  teamId: text('team_id').notNull(),
  slackUserId: text('slack_user_id').notNull(),
  kind: text('kind', { enum: ['link', 'session', 'ghlink', 'personal'] }).notNull(),
  expiresAt: at('expires_at').notNull(),
});

export const connections = pgTable(
  'connections',
  {
    teamId: text('team_id').notNull(),
    kind: text('kind', { enum: ['github', 'appstore', 'jira', 'trello', 'gitlab'] }).notNull(),
    secret: text('secret').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.kind] })],
);

/** Slack kişisi ↔ GitHub kullanıcısı. `verified` olmadan hiçbir yetki vermez. */
export const githubUsers = pgTable(
  'github_users',
  {
    teamId: text('team_id').notNull(),
    slackUserId: text('slack_user_id').notNull(),
    login: text('login').notNull(),
    verified: boolean('verified').notNull().default(false),
    codeHash: text('code_hash'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: at('expires_at'),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.slackUserId] })],
);

/** Yöneticinin eklediği MCP sunucuları. Adres ve anahtar `secret` içinde şifreli. */
export const mcpServers = pgTable(
  'mcp_servers',
  {
    id: serial('id').primaryKey(),
    teamId: text('team_id').notNull(),
    name: text('name').notNull(),
    host: text('host').notNull(),
    secret: text('secret').notNull(),
    tools: jsonb('tools')
      .$type<{ name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean; mode?: 'auto' | 'ask' | 'off' }[]>()
      .notNull(),
  },
  (t) => [uniqueIndex('mcp_team_name').on(t.teamId, t.name)],
);

/** Kişinin kendi okuma hesapları; yalnız `verified` iken ve yalnız sahibine açılır. */
export const personalAccounts = pgTable(
  'personal_accounts',
  {
    teamId: text('team_id').notNull(),
    slackUserId: text('slack_user_id').notNull(),
    secret: text('secret').notNull(),
    verified: boolean('verified').notNull().default(false),
    codeHash: text('code_hash'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: at('expires_at'),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.slackUserId] })],
);

/** Bu kurulumun GitHub uygulaması (tek satır). Gizli alanlar şifreli. */
export const githubAppConfig = pgTable('github_app', {
  id: integer('id').primaryKey().default(1),
  appId: text('app_id').notNull(),
  slug: text('slug').notNull(),
  clientId: text('client_id').notNull(),
  clientSecret: text('client_secret').notNull(),
  privateKey: text('private_key').notNull(),
});
