/** Satır farkı; onay kartında gösterilir. Değişen her satır görünür, aradakiler "…" olur. */
export function lineDiff(before: string, after: string): string {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const out: string[] = [`@@ satır ${start + 1} @@`];
  if (x.length * y.length > 4_000_000) {
    out.push(...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`));
  } else {
    // En uzun ortak alt dizi: sondan başa doldurulur.
    const t = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        if (!skipped) out.push(' …');
        skipped = true;
        i++;
        j++;
        continue;
      }
      skipped = false;
      if (j >= y.length || (i < x.length && t[i + 1][j] >= t[i][j + 1])) out.push(`-${x[i++]}`);
      else out.push(`+${y[j++]}`);
    }
  }
  return out.join('\n');
}
