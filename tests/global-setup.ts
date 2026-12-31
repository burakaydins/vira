import { Client } from 'pg';

export default async function setup() {
  const admin = new Client({ connectionString: 'postgres://vira:vira@127.0.0.1:5433/vira' });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS vira_test WITH (FORCE)');
  await admin.query('CREATE DATABASE vira_test');
  await admin.end();
  process.env.DATABASE_URL = 'postgres://vira:vira@127.0.0.1:5433/vira_test';
  const { migrateDb } = await import('../src/db/migrate');
  await migrateDb();
}
