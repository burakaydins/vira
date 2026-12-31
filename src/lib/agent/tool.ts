import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

export type Ctx = { teamId: string; userId: string; threadKey: string; /** Bu mesaj daha önce yarıda kaldı. */ retry?: boolean };

export type Tool<I = any> = {
  name: string;
  description: string;
  kind: 'read' | 'write';
  schema: z.ZodType<I>;
  /** Dışarıdan gelen araçlarda modele gösterilen JSON şeması; yoksa `schema`'dan üretilir. */
  inputSchema?: Record<string, unknown>;
  allowed?: (ctx: Ctx) => Promise<boolean>;
  /** Yazma araçlarında zorunlu: onay kartında görünen metin. */
  preview?: (input: I, ctx: Ctx) => Promise<string>;
  run: (input: I, ctx: Ctx) => Promise<string>;
};

export type ToolProvider = (ctx: Ctx) => Promise<Tool[]>;

/** Mesajı modele ve kullanıcıya gösterilebilen hata. Sır içermemeli. */
export class ToolError extends Error {}

export function toApiTool(t: Tool): Anthropic.Beta.BetaTool {
  const schema = { ...(t.inputSchema ?? (z.toJSONSchema(t.schema) as Record<string, unknown>)) };
  delete schema.$schema;
  return {
    name: t.name,
    description: t.description,
    input_schema: schema as Anthropic.Beta.BetaTool['input_schema'],
    eager_input_streaming: true,
  };
}
