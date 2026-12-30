import type { Row } from '@/lib/social';

export const measures = {
  paid: ['Paid bookings', 'By payment date'],
  net: ['Revenue', 'After refunds · USD'],
  visits: ['Site visits', 'By visit date'],
  checkouts: ['Checkout starts', 'By checkout date'],
  shoots: ['Scheduled shoots', 'By shoot date'],
} as const;
export type Measure = keyof typeof measures;
export type Group = 'account' | 'format' | 'link';

export function totals(rows: Row[]) {
  const result = { paid: 0, net: 0, visits: 0, checkouts: 0, shoots: 0 };
  for (const { counts } of rows) {
    for (const key of Object.keys(result) as Measure[]) result[key] += counts[key];
  }
  return result;
}

export function groupSources(rows: Row[], group: Group, measure: Measure) {
  const buckets = new Map<string, Row[]>();
  for (const row of rows) {
    const key =
      group === 'link'
        ? row.code
        : group === 'account'
          ? row.account
          : row.route === 'reel'
            ? row.format
              ? 'format:' + row.format
              : 'missing'
            : 'account';
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }
  return [...buckets]
    .map(([key, items]) => ({ key, source: items[0], counts: totals(items) }))
    .sort((a, b) => b.counts[measure] - a.counts[measure] || b.counts.visits - a.counts.visits);
}

// The API returns one catch-all row for checkouts with no tracked visit.
// Keep it available for reconciliation without crediting it to a social account.
export function socialScope(all: Row[], account: string, format: string, code: string) {
  const unknown = all.find((row) => row.code === 'unknown');
  const links = all.filter((row) => row.code !== 'unknown');
  const byAccount = links.filter((row) => !account || row.account === account);
  const formats = [...new Set(byAccount.flatMap((row) => (row.format ? [row.format] : [])))];
  const options = byAccount.filter((row) => !format || row.format === format);
  const selected = options.find((row) => row.code === code);
  const rows = code ? (selected ? [selected] : []) : options;
  return { links, unknown, formats, options, selected, rows };
}
