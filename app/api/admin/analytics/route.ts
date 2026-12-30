import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getUserSupabase } from '@/lib/supabase-server';
import { socialReport } from '@/lib/social.server';
import { analyticsAccess } from '@/lib/analytics-access';
import { canViewBookingFinances } from '@/lib/permissions';
import { readLedger, reportProblem } from '@/lib/payment-report.server';
import {
  allRows,
  capacity,
  shiftMonth,
  monthlyReport,
  type Reservation,
  type Shift,
  type StepEvent,
} from '@/lib/reporting';

export const runtime = 'nodejs';
export const maxDuration = 60;

type Slot = Shift & { availability_slot_locations: { location_id: string }[] };
async function readMonth(supabase: SupabaseClient, month: string) {
  const first = month + '-01',
    end = shiftMonth(month, 1) + '-01';
  const [members, locations, slots, bookings, events] = await Promise.all([
    supabase.from('members').select('id').eq('status', 'Active'),
    supabase.from('locations').select('id').eq('is_bookable', true).in('name', ['Shibuya', 'Shinjuku']),
    allRows<Slot>((a, b) =>
      supabase
        .from('availability_slots')
        .select('date,member_id,start_minutes,end_minutes,availability_slot_locations(location_id)')
        .gte('date', first)
        .lt('date', end)
        .order('id')
        .range(a, b),
    ),
    allRows<Reservation>((a, b) =>
      supabase
        .from('bookings')
        .select('date,assigned_member_id,status,payment_expires_at,start_minutes,end_minutes')
        .gte('date', first)
        .lt('date', end)
        .order('id')
        .range(a, b),
    ),
    allRows<StepEvent>((a, b) =>
      supabase
        .from('user_events')
        .select('session_id,tourist_id,event_type,properties,created_at')
        .gte('created_at', first + 'T00:00:00+09:00')
        .lt('created_at', end + 'T00:00:00+09:00')
        .in('event_type', ['booking_step_entered', 'payment_initiated'])
        .order('created_at')
        .order('id')
        .range(a, b),
    ),
  ]);
  if (members.error || locations.error) throw new Error();
  const active = new Set(members.data.map((m) => m.id));
  const bookable = new Set(locations.data.map((l) => l.id));
  const shifts = slots.filter(
    (s) => active.has(s.member_id) && s.availability_slot_locations.some((l) => bookable.has(l.location_id)),
  );
  return { slots: capacity(shifts, bookings, Date.now()), events };
}

export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const reject = (status: number) =>
    NextResponse.json({ error: 'Analytics unavailable.' }, { status, headers });
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return reject(401);
  const caller = getUserSupabase(auth);
  const {
    data: { user },
    error,
  } = await caller.auth.getUser();
  if (error || !user) return reject(401);
  const { data: member, error: memberError } = await caller
    .from('members')
    .select('id,role,status')
    .eq('id', user.id)
    .maybeSingle();
  const access = analyticsAccess(member);
  if (memberError || !access || member?.id !== user.id) return reject(403);
  if (access === 'owner' && !(await canViewBookingFinances(caller))) return reject(403);
  const month = req.nextUrl.searchParams.get('month');
  if (!month || !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month)) return reject(400);

  try {
    // Only the approved summary reader needs a server-side projection across
    // owner-only rows. No identifiers, raw events or ledger leave that branch.
    const db =
      access === 'owner'
        ? caller
        : createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
    let problem: string | undefined;
    const [{ slots, events }, ledger] = await Promise.all([
      readMonth(db, month),
      readLedger(db).catch((error) => {
        problem = reportProblem(error);
        return null;
      }),
    ]);
    const report = monthlyReport(month, slots, events, ledger, access);
    const social = access === 'owner' && req.nextUrl.searchParams.get('social') === '1'
      ? await socialReport(month, ledger).catch(() => null)
      : undefined;
    return NextResponse.json({ ...report, social, problem: access === 'owner' ? problem : undefined }, { headers });
  } catch {
    return reject(502);
  }
}
