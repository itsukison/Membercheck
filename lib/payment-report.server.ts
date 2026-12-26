import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { allRows, reconcile, type Booking, type Charge } from '@/lib/reporting';

// Only these fixed diagnostic strings can be sent to the dashboard. SDK
// exceptions may include sensitive request data and must stay private.
class ReportFailure extends Error {}
export function reportProblem(error: unknown) {
  const reason = error instanceof ReportFailure ? error.message : 'Could not reconcile booking records.';
  console.error('Payment report unavailable:', reason);
  return reason;
}

async function capturedCharges() {
  // Keep live, read-only reporting independent from refund credentials.
  const key = process.env.STRIPE_REPORTING_KEY?.trim();
  if (!key) throw new ReportFailure('Live Stripe reporting is not configured.');
  if (process.env.VERCEL_ENV === 'production' && key.includes('_test_'))
    throw new ReportFailure('Stripe reporting requires live mode.');
  const stripe = new Stripe(key, {
    apiVersion: '2026-03-25.dahlia',
    appInfo: { name: 'Studio ON reporting' },
  });
  const charges: Charge[] = [];
  // Stripe's async iterator follows every page. Discard customer and card fields here.
  for await (const c of stripe.charges.list({ limit: 100 })) {
    if (process.env.VERCEL_ENV === 'production' && !c.livemode)
      throw new ReportFailure('Stripe reporting requires live mode.');
    if (!c.paid || c.status !== 'succeeded' || !c.captured || !c.amount_captured) continue;
    charges.push({
      id: c.id,
      intent: typeof c.payment_intent === 'string' ? c.payment_intent : (c.payment_intent?.id ?? null),
      amount_captured: c.amount_captured,
      amount_refunded: c.amount_refunded,
      created: c.created,
      currency: c.currency,
      disputed: c.disputed,
      kind: c.metadata?.kind,
      bookingId: c.metadata?.booking_id,
    });
  }
  return charges;
}

export async function readLedger(db: SupabaseClient) {
  const [bookings, charges] = await Promise.all([
    allRows<Booking>((from, to) =>
      db
        .from('bookings')
        .select(
          'id,tourist_id,date,status,created_at,client_email,payment_status,payment_confirmed,stripe_payment_intent_id,stripe_charge_id,refund_amount_cents',
        )
        .order('created_at')
        .order('id')
        .range(from, to),
    ).catch(() => {
      throw new ReportFailure('Could not read Supabase payment fields.');
    }),
    capturedCharges().catch((error) => {
      if (error instanceof ReportFailure) throw error;
      switch (error?.statusCode) {
        case 401:
          throw new ReportFailure('Stripe rejected the configured key.');
        case 403:
          throw new ReportFailure('Stripe denied access to charges.');
        case 429:
          throw new ReportFailure('Stripe is rate limiting requests.');
        case 400:
          throw new ReportFailure('Stripe rejected the charge query.');
      }
      throw new ReportFailure(
        error instanceof TypeError
          ? 'Could not process Stripe charge data.'
          : 'Could not load Stripe charges.',
      );
    }),
  ]);
  const ledger = reconcile(bookings, charges);
  // A key for the wrong Stripe account must not produce a convincing all-zero report.
  if (
    bookings.some((b) => b.payment_confirmed && b.stripe_payment_intent_id) &&
    !Object.values(ledger.payments).some((p) => p.day)
  )
    throw new ReportFailure(
      charges.length
        ? 'No Stripe charges matched the booking identifiers.'
        : 'Stripe returned no captured charges. Check the account and live mode.',
    );
  return ledger;
}
