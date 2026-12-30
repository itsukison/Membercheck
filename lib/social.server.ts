import { createClient } from '@supabase/supabase-js';
import { allRows, shiftMonth, type Ledger } from './reporting';
import {
  calculateSocial,
  type Source,
  type Visit,
  type Total,
  type Checkout,
  type SocialReport,
} from './social';

export function socialDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
export function configured() {
  return Boolean(process.env.ZERNIO_API_KEY && process.env.ZERNIO_MAIN_INSTAGRAM_ID);
}
export async function socialReport(month: string, ledger: Ledger | null): Promise<SocialReport> {
  const db = socialDb();
  // Visits for late-month posts can fall in the next 91 days.
  const until = new Date(
    Date.parse(shiftMonth(month, 1) + '-01T00:00:00+09:00') + 91 * 86400000,
  ).toISOString();
  const v = 'code,visited_at,cohort_key';
  const [sources, visits, checkouts, totals, sync] = await Promise.all([
    allRows<Source>((a, b) =>
      db
        .from('social_sources')
        .select('*')
        .order('created_at', { ascending: false })
        .order('code')
        .range(a, b),
    ),
    allRows<Visit>((a, b) =>
      db
        .from('social_visits')
        .select(v)
        .gte('visited_at', month + '-01T00:00:00+09:00')
        .lt('visited_at', until)
        .order('id')
        .range(a, b),
    ),
    allRows<Checkout>((a, b) =>
      db
        .from('social_checkouts')
        .select(
          'booking_id,started_at,first:social_visits!first_visit(' +
            v +
            '),last:social_visits!last_visit(' +
            v +
            ')',
        )
        .order('booking_id')
        .range(a, b)
        .overrideTypes<Checkout[], { merge: false }>(),
    ),
    allRows<Total>((a, b) =>
      db.from('social_totals').select('*').order('code').order('metric').order('observed_at').range(a, b),
    ),
    db.from('social_sync').select('status,attempted_at').eq('provider', 'zernio').maybeSingle(),
  ]);
  if (sync.error) throw new Error('Sync state unavailable');
  const report = (model: 'first' | 'last') =>
    calculateSocial(sources, visits, checkouts, totals, ledger, month, model);
  return {
    first: report('first'),
    last: report('last'),
    available: !!ledger,
    configured: configured(),
    sync: sync.data,
  };
}
