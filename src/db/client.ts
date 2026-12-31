import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const globals = globalThis as { viraPool?: Pool };

export const pool = (globals.viraPool ??= new Pool({ connectionString: process.env.DATABASE_URL }));
export const db = drizzle(pool, { schema });
