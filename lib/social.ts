import type { Ledger } from './reporting';

export const accounts = {
  ig_main: 'Instagram · @studio.on.snap',
  ig_sub: 'Instagram · @japan.travel_tips_',
  tt_main: 'TikTok · @studio.on.snap',
  tt_sub: 'TikTok · @japan.travel_tips_',
};
export const labels = {
  views: 'Views',
  japan: 'Japan comments',
  opens: 'Opening DMs',
  sends: 'Links sent',
  clicks: 'Link clicks',
};
export type Metric = keyof typeof labels;
export type Source = {
  code: string;
  title: string;
  account: keyof typeof accounts;
  route: 'reel' | 'bio' | 'dm';
  format: string | null;
  post_id: string | null;
  published_at: string | null;
  scheduled_at: string | null;
  verified_at: string | null;
};
export type Total = {
  code: string;
  metric: Metric;
  observed_at: string;
  value: number;
  origin: 'manual' | 'zernio';
};
export type Visit = { code: string; visited_at: string; cohort_key: string };
export type Checkout = { booking_id: string; started_at: string; first: Visit | null; last: Visit | null };
export const ages = [7, 30, 90];
const day = 86400000;
export function linkFor(code: string) {
  return 'https://www.studio-on.org/?src=' + code;
}
export function tokyoMonth(date: string) {
  return new Date(Date.parse(date) + 9 * 3600000).toISOString().slice(0, 7);
}
export function manualTotals(
  code: string,
  data: Record<string, unknown>,
  observed: string,
  now = Date.now(),
) {
  const at = Date.parse(observed);
  if (!Number.isFinite(at) || at > now || at < Date.UTC(2020, 0, 1)) return [];
  const rows: Total[] = [];
  for (const metric of Object.keys(labels) as Metric[]) {
    const value = data[metric];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})$/.test(value)) return [];
    rows.push({
      code,
      metric,
      observed_at: new Date(at).toISOString(),
      value: Number(value),
      origin: 'manual',
    });
  }
  return rows;
}

function counters() {
  return { visits: 0, visitors: 0, checkouts: 0, buyers: 0, conversions: 0, paid: 0, shoots: 0, net: 0 };
}
export type Counts = ReturnType<typeof counters>;
export type Comparison = {
  views: number;
  conversions: number;
  net: number;
  observed: string;
  visits: number;
  starts: number;
  social: Partial<Record<Metric, Total>>;
};
export type Row = Source & {
  latest: Partial<Record<Metric, Total>>;
  counts: Counts;
  comparison: Record<number, Comparison>;
};
const unknown: Source = {
  code: 'unknown',
  title: 'Unknown source',
  account: 'ig_main',
  route: 'bio',
  format: null,
  post_id: null,
  published_at: null,
  scheduled_at: null,
  verified_at: null,
};
export function calculateSocial(
  sources: Source[],
  visits: Visit[],
  checkouts: Checkout[],
  totals: Total[],
  ledger: Ledger | null,
  month: string,
  model: 'first' | 'last',
) {
  const rows = new Map<string, Row>();
  const visitors = new Map<string, Set<string>>();
  const buyers = new Map<string, Set<string>>();
  for (const s of [...sources, unknown]) {
    rows.set(s.code, { ...s, counts: counters(), latest: {}, comparison: {} });
    visitors.set(s.code, new Set());
    buyers.set(s.code, new Set());
  }
  for (const t of totals) {
    const row = rows.get(t.code);
    if (!row) continue;
    const prev = row.latest[t.metric];
    if (!prev || Date.parse(t.observed_at) > Date.parse(prev.observed_at)) row.latest[t.metric] = t;
    // Use the earliest complete observation in the requested age band.
    if (
      t.metric !== 'views' ||
      !row.published_at ||
      !row.verified_at ||
      !row.post_id ||
      !row.format ||
      Date.parse(row.verified_at) > Date.parse(row.published_at)
    )
      continue;
    const age = Math.floor((Date.parse(t.observed_at) - Date.parse(row.published_at)) / day);
    if (!ages.includes(age)) continue;
    const old = row.comparison[age];
    if (!old || Date.parse(t.observed_at) < Date.parse(old.observed)) {
      row.comparison[age] = {
        views: t.value,
        conversions: 0,
        net: 0,
        observed: t.observed_at,
        visits: 0,
        starts: 0,
        social: {},
      };
    }
  }
  for (const t of totals) {
    const row = rows.get(t.code);
    if (!row?.published_at) continue;
    const age = Math.floor((Date.parse(t.observed_at) - Date.parse(row.published_at)) / day);
    const sample = row.comparison[age];
    if (!sample) continue;
    const old = sample.social[t.metric];
    if (!old || Date.parse(t.observed_at) < Date.parse(old.observed_at)) sample.social[t.metric] = t;
  }
  function matchingSamples(v: Visit) {
    const row = rows.get(v.code);
    if (!row?.published_at || Date.parse(v.visited_at) < Date.parse(row.published_at)) return [];
    return Object.values(row.comparison).filter((s) => Date.parse(v.visited_at) <= Date.parse(s.observed));
  }
  for (const v of visits) {
    for (const sample of matchingSamples(v)) sample.visits++;
    const row = rows.get(v.code);
    if (!row || tokyoMonth(v.visited_at) !== month) continue;
    row.counts.visits++;
    visitors.get(v.code)!.add(v.cohort_key);
  }
  const match = new Map(checkouts.map((c) => [c.booking_id, c[model]]));
  const resolve = (v?: Visit | null) => rows.get(v?.code ?? '') ?? rows.get('unknown')!;
  for (const c of checkouts) {
    const touch = c[model];
    if (touch) for (const sample of matchingSamples(touch)) sample.starts++;
    if (tokyoMonth(c.started_at) === month) resolve(c[model]).counts.checkouts++;
  }
  for (const [id, payment] of Object.entries(ledger?.payments ?? {})) {
    const v = match.get(id);
    const row = resolve(v);
    const full = payment.outcome === 'paid';
    const net = payment.captured - payment.refunded;
    if (payment.day?.startsWith(month)) {
      if (full) row.counts.paid++;
      row.counts.net += net;
    }
    if (full && payment.shoot.startsWith(month)) row.counts.shoots++;
    if (!v) continue;
    if (full && tokyoMonth(v.visited_at) === month) {
      buyers.get(row.code)!.add(v.cohort_key);
      row.counts.conversions++;
    }
    // Compare bookings arising from visits through the same cutoff as the view snapshot.
    for (const sample of matchingSamples(v)) {
      if (full) sample.conversions++;
      sample.net += net;
    }
  }
  for (const row of rows.values()) {
    row.counts.visitors = visitors.get(row.code)!.size;
    row.counts.buyers = buyers.get(row.code)!.size;
  }
  return [...rows.values()];
}
export type SocialReport = {
  first: Row[];
  last: Row[];
  available: boolean;
  configured: boolean;
  sync: { status: string; attempted_at: string } | null;
};
