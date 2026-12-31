import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../src/db/client';
import { jobs } from '../src/db/schema';
import { claim, enqueue, finish } from '../src/lib/queue';
import { resetDb } from './db';

beforeEach(resetDb);

const job = (threadKey: string, dedupeKey: string) => ({
  teamId: 'T1', threadKey, dedupeKey, kind: 'message' as const, payload: {},
});
const expireLeases = () => db.update(jobs).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(jobs.status, 'running'));

test('aynı konudaki iş sırayla, farklı konular birlikte alınır', async () => {
  await enqueue(job('c:1', 'a'));
  await enqueue(job('c:1', 'b'));
  await enqueue(job('c:2', 'c'));
  const first = (await claim())!;
  expect(first.dedupeKey).toBe('a');
  expect((await claim())!.dedupeKey).toBe('c');
  expect(await claim()).toBeNull();
  await finish(first.id, 'done');
  expect((await claim())!.dedupeKey).toBe('b');
});

test('süresi geçen iş deneme sayısıyla birlikte yeniden alınır', async () => {
  await enqueue(job('c:1', 'a'));
  expect((await claim())!.attempts).toBe(1);
  await expireLeases();
  expect((await claim())!.attempts).toBe(2);
});

test('aynı anda iki işçi aynı konudan iki iş alamaz', async () => {
  await enqueue(job('c:1', 'a'));
  await enqueue(job('c:1', 'b'));
  const got = await Promise.all([claim(), claim(), claim()]);
  expect(got.filter(Boolean)).toHaveLength(1);
});
