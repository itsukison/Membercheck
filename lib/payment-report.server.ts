import type { SupabaseClient } from '@supabase/supabase-js';
import { allRows, reconcile, type Booking, type Charge } from '@/lib/reporting';

async function capturedCharges() {
  const { stripe } = await import('@/lib/stripe');
  const charges: Charge[] = [];
  // Stripe's async iterator follows every page. Discard customer and card fields here.
  for await (const c of stripe.charges.list({ limit: 100 })) {
    if (!c.paid || c.status !== 'succeeded' || !c.captured || !c.amount_captured) continue;
    charges.push({
      id: c.id,
      intent: typeof c.payment_intent === 'string' ? c.payment_intent : (c.payment_intent?.id ?? null),
      amount_captured: c.amount_captured,
      amount_refunded: c.amount_refunded,
      created: c.created,
      currency: c.currency,
      disputed: c.disputed,
      kind: c.metadata.kind,
      bookingId: c.metadata.booking_id,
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
    ),
    capturedCharges(),
  ]);
  const ledger = reconcile(bookings, charges);
  // A key for the wrong Stripe account must not produce a convincing all-zero report.
  if (
    bookings.some((b) => b.payment_confirmed && b.stripe_payment_intent_id) &&
    !Object.values(ledger.payments).some((p) => p.day)
  )
    throw new Error('Could not match Stripe charges.');
  return ledger;
}
