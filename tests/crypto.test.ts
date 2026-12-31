import { expect, test } from 'vitest';
import { open, seal } from '../src/lib/crypto';

test('mühürlenen değer yalnız aynı bağlamla açılır', () => {
  const s = seal('gizli', 'team:T1:anthropic');
  expect(s).not.toContain('gizli');
  expect(open(s, 'team:T1:anthropic')).toBe('gizli');
  expect(() => open(s, 'team:T2:anthropic')).toThrow();
});

test('kısaltılmış etiket kabul edilmez', () => {
  const [iv, tag, data] = seal('gizli', 'x').split('.');
  const short = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64');
  expect(() => open([iv, short, data].join('.'), 'x')).toThrow();
});
